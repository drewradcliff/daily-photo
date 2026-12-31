import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { familyLinks, photos, uploadLinks } from "@/db/schema";
import type { PhotoStore } from "./blob";
import { validatedJpeg } from "./jpeg";
import { MAX_JPEG_BYTES } from "./image-limits";
import { MAX_ALBUM_PHOTOS, pathFor } from "./photos";
import {
  LINK_DAILY_ATTEMPTS,
  LINK_TOTAL_ATTEMPTS,
  LINK_TOKEN_PATTERN,
} from "./upload-link-limits";

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

function familyUnlimitedUntil(now: Date) {
  const value = process.env.FAMILY_UPLOAD_UNLIMITED_UNTIL;
  if (!value || !/^\d{4}-/.test(value)) return null;
  const expiry = new Date(value);
  if (!(expiry > now)) return null;
  // Round-trip to reject local times, offsets and normalized invalid dates.
  const iso = expiry.toISOString();
  return value === iso || value === iso.replace(".000Z", "Z") ? iso : null;
}

function tokenFrom(request: Request) {
  const value = /^Bearer ([0-9a-f]{64})$/.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  return value && LINK_TOKEN_PATTERN.test(value) ? hash(value) : null;
}

function result(status: number) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (status === 401) headers.set("WWW-Authenticate", "Bearer");
  return new Response(null, { status, headers });
}

async function readJpeg(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_JPEG_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!length) return null;
  return validatedJpeg(
    new File([new Uint8Array(Buffer.concat(chunks, length))], "photo.jpg", {
      type: "image/jpeg",
    }),
  );
}

export function createGuestUploads(
  db: PgDatabase<PgQueryResultHKT>,
  store: PhotoStore,
  sessionUser: () => Promise<string | null>,
  adminIds: ReadonlySet<string>,
  // Fixed per service instance, never chosen by a request.
  links: typeof uploadLinks = uploadLinks,
) {
  async function admin() {
    const id = await sessionUser();
    return id && adminIds.has(id) ? id : null;
  }

  function activeHash(digest: string) {
    return and(eq(links.tokenHash, digest), isNull(links.revokedAt));
  }

  const family = links === familyLinks;

  function quota(row: typeof links.$inferSelect, now = new Date()) {
    const unlimitedUntil = family ? familyUnlimitedUntil(now) : null;
    const used = row.day === utcDay(now) ? row.attemptsDay : 0;
    // null means uncapped. Zero always means exhausted.
    return {
      remaining: family
        ? null
        : Math.max(0, LINK_TOTAL_ATTEMPTS - row.attemptsTotal),
      todayRemaining: unlimitedUntil
        ? null
        : Math.max(0, LINK_DAILY_ATTEMPTS - used),
      unlimitedUntil,
    };
  }

  function available(row: typeof links.$inferSelect, now: Date) {
    const { remaining, todayRemaining } = quota(row, now);
    return remaining !== 0 && todayRemaining !== 0;
  }

  return {
    async currentLink() {
      const owner = await admin();
      if (!owner) return null;
      const [link] = await db
        .select()
        .from(links)
        .where(and(eq(links.ownerId, owner), isNull(links.revokedAt)));
      if (!link) return { active: false as const };
      // Never return the hash, owner or device credentials.
      return {
        active: true as const,
        createdAt: link.createdAt.toISOString(),
        ...quota(link),
      };
    },

    async generateLink() {
      const owner = await admin();
      if (!owner) return null;
      const token = randomBytes(32).toString("hex");
      const digest = hash(token);
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(links)
          .where(eq(links.ownerId, owner))
          .for("update");
        if (existing && !existing.revokedAt) return null;
        if (existing) {
          // Revoking/replacing never resets today's owner-level quota.
          await tx
            .update(links)
            .set({
              tokenHash: digest,
              revokedAt: null,
              createdAt: new Date(),
              attemptsTotal: 0,
              day: utcDay(),
              attemptsDay: existing.day === utcDay() ? existing.attemptsDay : 0,
            })
            .where(eq(links.ownerId, owner));
        } else {
          const [inserted] = await tx
            .insert(links)
            .values({ ownerId: owner, tokenHash: digest, day: utcDay() })
            .onConflictDoNothing({ target: links.ownerId })
            .returning({ ownerId: links.ownerId });
          if (!inserted) return null;
        }
        return token;
      });
    },

    async revokeLink() {
      const owner = await admin();
      if (!owner) return false;
      await db
        .update(links)
        .set({ revokedAt: new Date() })
        .where(and(eq(links.ownerId, owner), isNull(links.revokedAt)));
      return true;
    },

    async check(request: Request) {
      const digest = tokenFrom(request);
      if (!digest) return result(401);
      try {
        const [link] = await db.select().from(links).where(activeHash(digest));
        if (!link || !adminIds.has(link.ownerId)) return result(401);
        if (!available(link, new Date())) return result(429);
        if (family) {
          // Advisory only. Publication checks again under the owner lock.
          const [{ total }] = await db
            .select({ total: count() })
            .from(photos)
            .where(eq(photos.ownerId, link.ownerId));
          if (total >= MAX_ALBUM_PHOTOS) return result(429);
        }
        return result(204);
      } catch {
        return result(503);
      }
    },

    async upload(request: Request) {
      const digest = tokenFrom(request);
      if (!digest) return result(401);
      if (request.headers.get("content-type") !== "image/jpeg")
        return result(415);
      const length = request.headers.get("content-length");
      if (
        length !== null &&
        (!/^\d+$/.test(length) || Number(length) > MAX_JPEG_BYTES)
      )
        return result(413);

      try {
        // Charge an authorized attempt before decoding; durable, row-locked
        // limits hold across concurrent requests, processes and restarts.
        const reservation = await db.transaction(async (tx) => {
          const [link] = await tx
            .select()
            .from(links)
            .where(activeHash(digest))
            .for("update");
          if (!link || !adminIds.has(link.ownerId))
            return { status: 401 as const };
          const now = new Date();
          if (!available(link, now)) return { status: 429 as const };
          const today = utcDay(now);
          await tx
            .update(links)
            .set({
              day: today,
              attemptsDay: (link.day === today ? link.attemptsDay : 0) + 1,
              attemptsTotal: link.attemptsTotal + 1,
            })
            .where(eq(links.ownerId, link.ownerId));
          return { status: 204 as const, owner: link.ownerId };
        });
        if (reservation.status !== 204) return result(reservation.status);
        const jpeg = await readJpeg(request);
        if (!jpeg) return result(400);

        const owner = reservation.owner;
        const id = randomUUID();
        const pathname = pathFor(owner, id);
        let stored = false;
        try {
          // Lock and recheck the exact link again. A revoke/replace that
          // completes before this transaction cannot publish an upload.
          const status = await db.transaction(async (tx) => {
            const [link] = await tx
              .select()
              .from(links)
              .where(activeHash(digest))
              .for("update");
            if (!link || link.ownerId !== owner || !adminIds.has(owner))
              return 401;
            await tx.execute(
              sql`SELECT pg_advisory_xact_lock(hashtextextended(${owner}, 0))`,
            );
            const [{ total }] = await tx
              .select({ total: count() })
              .from(photos)
              .where(eq(photos.ownerId, owner));
            if (total >= MAX_ALBUM_PHOTOS) return 429;
            await store.put(pathname, jpeg);
            stored = true;
            await tx.insert(photos).values({ id, ownerId: owner });
            return 204;
          });
          return result(status);
        } catch {
          // Fresh UUID; compensate only our own successful Blob put.
          if (stored) {
            try {
              await store.delete(pathname);
            } catch {
              /* private orphan; no details */
            }
          }
          return result(503);
        }
      } catch {
        return result(503);
      }
    },
  };
}
