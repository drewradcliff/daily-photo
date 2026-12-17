import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { devices, photos } from "@/db/schema";
import type { PhotoStore } from "./blob";
import { validatedJpeg } from "./jpeg";

const isId = (id: string) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

// Only called with a generated UUID or the result of an owner-scoped DB query.
function pathFor(owner: string, id: string) {
  return `photos/${hash(owner)}/${id}.jpg`;
}

function ownedPhoto(owner: string, id: string) {
  return and(eq(photos.ownerId, owner), eq(photos.id, id));
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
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
  async function rotation(owner: string) {
    const rows = await db
      .select({ id: photos.id, activatedAt: photos.activatedAt })
      .from(photos)
      .where(eq(photos.ownerId, owner))
      .orderBy(photos.createdAt, photos.id);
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
      await store.put(path, jpeg);
      try {
        await db.insert(photos).values({ id, ownerId: owner });
      } catch (error) {
        // Compensate only for our own successful write at this fresh path.
        await store.delete(path);
        throw error;
      }
      return true;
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
      const token = /^Bearer ([0-9a-f]{64})$/i.exec(
        request.headers.get("authorization") ?? "",
      )?.[1];
      if (!token || !isId(deviceId)) return denied(401);
      try {
        const [grant] = await db
          .select({ owner: devices.ownerId })
          .from(devices)
          .where(
            and(
              eq(devices.id, deviceId),
              eq(devices.tokenHash, hash(token)),
              eq(devices.scope, "photo:read-active"),
              isNull(devices.revokedAt),
            ),
          );
        if (!grant || !adminIds.has(grant.owner)) return denied(401);
        const { activeId } = await rotation(grant.owner);
        if (!activeId) return denied(404);
        return await stream(grant.owner, activeId);
      } catch {
        return denied(503);
      }
    },
  };
}
