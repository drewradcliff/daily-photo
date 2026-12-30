import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { devices, familyLinks, photos } from "@/db/schema";
import type { PhotoStore } from "./blob";
import { validatedJpeg } from "./jpeg";
import { MAX_JPEG_BYTES } from "./image-limits";

export const MAX_ALBUM_PHOTOS = 1000;

const isId = (id: string) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

// Only called with a generated UUID or the result of an owner-scoped DB query.
export function pathFor(owner: string, id: string) {
  return `photos/${hash(owner)}/${id}.jpg`;
}

function ownedPhoto(owner: string, id: string) {
  return and(eq(photos.ownerId, owner), eq(photos.id, id));
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

function denied(status: number) {
  const headers = new Headers(privateHeaders);
  if (status === 401) headers.set("WWW-Authenticate", "Bearer");
  return new Response(null, { status, headers });
}

export function createPhotos(
  db: PgDatabase<PgQueryResultHKT>,
  store: PhotoStore,
  sessionUser: () => Promise<string | null>,
  adminIds: ReadonlySet<string>,
) {
  async function admin() {
    const id = await sessionUser();
    return id && adminIds.has(id) ? id : null;
  }

  // The last manual selection starts the cycle. A device GET never mutates it.
  async function rotation(owner: string, bounded = false) {
    const query = db
      .select({ id: photos.id, activatedAt: photos.activatedAt })
      .from(photos)
      .where(eq(photos.ownerId, owner))
      .orderBy(photos.createdAt, photos.id);
    const rows = await (bounded ? query.limit(MAX_ALBUM_PHOTOS + 1) : query);
    const index = rows.findIndex((row) => row.activatedAt !== null);
    const start = rows[index]?.activatedAt;
    if (!start) return { rows, activeId: null };
    const days = Math.max(
      0,
      Math.floor((Date.now() - start.getTime()) / 86_400_000),
    );
    return { rows, activeId: rows[(index + days) % rows.length].id };
  }

  async function stream(owner: string, id: string) {
    const body = await store.get(pathFor(owner, id));
    if (!body) return denied(404);
    return new Response(body, {
      headers: { ...privateHeaders, "Content-Type": "image/jpeg" },
    });
  }

  // Existing grants retain active-only access. Album access explicitly expands
  // the permission; never expose the gallery under an old, narrower grant.
  async function deviceGrant(request: Request, deviceId: string) {
    const token = /^Bearer ([0-9a-f]{64})$/i.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    if (!token || !isId(deviceId)) return null;
    const [grant] = await db
      .select({ owner: devices.ownerId, scope: devices.scope })
      .from(devices)
      .where(
        and(
          eq(devices.id, deviceId),
          eq(devices.tokenHash, hash(token)),
          isNull(devices.revokedAt),
        ),
      );
    if (
      !grant ||
      !adminIds.has(grant.owner) ||
      !["photo:read-active", "photo:read-album"].includes(grant.scope)
    )
      return null;
    return grant;
  }

  // Reads only family grants, so upload-only links and device tokens fail here.
  async function familyOwner(request: Request) {
    const token = /^Bearer ([0-9a-f]{64})$/.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    if (!token) return null;
    const [link] = await db
      .select({ owner: familyLinks.ownerId })
      .from(familyLinks)
      .where(
        and(
          eq(familyLinks.tokenHash, hash(token)),
          isNull(familyLinks.revokedAt),
        ),
      );
    return link && adminIds.has(link.owner) ? link.owner : null;
  }

  async function ownedJpeg(owner: string, id: string) {
    if (!isId(id)) return denied(404);
    const [photo] = await db
      .select({ id: photos.id })
      .from(photos)
      .where(ownedPhoto(owner, id));
    if (!photo) return denied(404);
    return albumJpeg(owner, photo.id);
  }

  // Download only one immutable, owner-scoped JPEG per request. Limit buffering
  // even if storage returns unexpected data; checksum covers the exact bytes.
  async function albumJpeg(owner: string, id: string) {
    const body = await store.get(pathFor(owner, id));
    if (!body) return denied(404);
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > MAX_JPEG_BYTES) {
          await reader.cancel();
          return denied(503);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = Buffer.concat(chunks, length);
    if (!length) return denied(503);
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...privateHeaders,
        "Content-Type": "image/jpeg",
        "Content-Length": String(length),
        "X-Photo-SHA256": createHash("sha256").update(bytes).digest("hex"),
      },
    });
  }

  return {
    async dashboard() {
      const owner = await admin();
      if (!owner) return null;
      const { rows, activeId } = await rotation(owner);
      return rows.map(({ id }) => ({ id, isActive: id === activeId }));
    },

    async upload(file: File) {
      const owner = await admin();
      if (!owner) return false;
      const jpeg = await validatedJpeg(file);
      if (!jpeg) return false;
      const id = randomUUID();
      const path = pathFor(owner, id);
      let stored = false;
      try {
        return await db.transaction(async (tx) => {
          // Serialize uploads for this owner with guest publication.
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${owner}, 0))`,
          );
          const [{ total }] = await tx
            .select({ total: count() })
            .from(photos)
            .where(eq(photos.ownerId, owner));
          if (total >= MAX_ALBUM_PHOTOS) return false;
          await store.put(path, jpeg);
          stored = true;
          await tx.insert(photos).values({ id, ownerId: owner });
          return true;
        });
      } catch (error) {
        // Compensate only for our own successful write at this fresh path.
        if (stored) await store.delete(path);
        throw error;
      }
    },

    async activate(id: string) {
      const owner = await admin();
      if (!owner || !isId(id)) return false;
      return db.transaction(async (tx) => {
        const [target] = await tx
          .select({ id: photos.id })
          .from(photos)
          .where(ownedPhoto(owner, id))
          .for("update");
        if (!target) return false;
        await tx
          .update(photos)
          .set({ activatedAt: null })
          .where(and(eq(photos.ownerId, owner), isNotNull(photos.activatedAt)));
        await tx
          .update(photos)
          .set({ activatedAt: new Date() })
          .where(ownedPhoto(owner, target.id));
        return true;
      });
    },

    async remove(id: string) {
      const owner = await admin();
      if (!owner || !isId(id)) return false;
      return db.transaction(async (tx) => {
        const [removed] = await tx
          .delete(photos)
          .where(ownedPhoto(owner, id))
          .returning({ id: photos.id });
        if (!removed) return false;
        // A storage error rolls back the row deletion so an admin can retry.
        await store.delete(pathFor(owner, removed.id));
        return true;
      });
    },

    async adminImage(id: string) {
      try {
        const owner = await admin();
        if (!owner) return denied(403);
        if (!isId(id)) return denied(404);
        const [photo] = await db
          .select({ id: photos.id })
          .from(photos)
          .where(ownedPhoto(owner, id));
        if (!photo) return denied(404);
        return await stream(owner, photo.id);
      } catch {
        return denied(503);
      }
    },

    async deviceImage(request: Request, deviceId: string) {
      try {
        const grant = await deviceGrant(request, deviceId);
        if (!grant) return denied(401);
        const { activeId } = await rotation(grant.owner);
        if (!activeId) return denied(404);
        return await stream(grant.owner, activeId);
      } catch {
        return denied(503);
      }
    },

    async deviceAlbum(request: Request, deviceId: string) {
      try {
        const grant = await deviceGrant(request, deviceId);
        if (!grant) return denied(401);
        if (grant.scope !== "photo:read-album") return denied(403);
        const { rows, activeId } = await rotation(grant.owner, true);
        if (rows.length > MAX_ALBUM_PHOTOS) return denied(413);
        // IDs are immutable and upload-ordered. No owner, token or Blob URL
        // reaches the device. A manifest GET reads no image objects.
        return Response.json(
          { version: 1, activeId, photos: rows.map(({ id }) => id) },
          { headers: privateHeaders },
        );
      } catch {
        return denied(503);
      }
    },

    async deviceAlbumPhoto(
      request: Request,
      deviceId: string,
      photoId: string,
    ) {
      try {
        const grant = await deviceGrant(request, deviceId);
        if (!grant) return denied(401);
        if (grant.scope !== "photo:read-album") return denied(403);
        return await ownedJpeg(grant.owner, photoId);
      } catch {
        return denied(503);
      }
    },

    async familyAlbum(request: Request) {
      try {
        const owner = await familyOwner(request);
        if (!owner) return denied(401);
        const { rows } = await rotation(owner, true);
        if (rows.length > MAX_ALBUM_PHOTOS) return denied(413);
        return Response.json(
          { photos: rows.map(({ id }) => id).reverse() },
          { headers: privateHeaders },
        );
      } catch {
        return denied(503);
      }
    },

    async familyPhoto(request: Request, photoId: string) {
      try {
        const owner = await familyOwner(request);
        if (!owner) return denied(401);
        return await ownedJpeg(owner, photoId);
      } catch {
        return denied(503);
      }
    },
  };
}
