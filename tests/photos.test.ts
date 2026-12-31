import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import sharp from "sharp";
import { devices, familyLinks, photos, uploadLinks } from "@/db/schema";
import { createGuestUploads } from "@/lib/guest-uploads";
import {
  LINK_DAILY_ATTEMPTS,
  LINK_TOTAL_ATTEMPTS,
} from "@/lib/upload-link-limits";
import { createBlobStore, type PhotoStore } from "@/lib/blob";
import { MAX_EDGE, MAX_JPEG_BYTES } from "@/lib/image-limits";
import { createPhotos } from "@/lib/photos";

const client = new PGlite();
const db = drizzle(client);
const files = new Map<string, Buffer>();
const calls: string[] = [];
function metadata(pathname: string) {
  return {
    pathname,
    contentType: "image/jpeg",
    etag: "fixture",
    contentDisposition: "inline",
    url: "https://private.invalid/photo",
    downloadUrl: "https://private.invalid/download",
  };
}

// Run the production adapter with an in-memory SDK double. No network or credentials.
const store = createBlobStore({
  async put(path, bytes, options) {
    calls.push("put");
    assert.deepEqual(options, {
      access: "private",
      contentType: "image/jpeg",
      addRandomSuffix: false,
      allowOverwrite: false,
    });
    assert.ok(!files.has(path));
    assert.ok(Buffer.isBuffer(bytes));
    files.set(path, bytes);
    return metadata(path);
  },
  async get(path, options) {
    calls.push("get");
    assert.deepEqual(options, { access: "private" });
    const bytes = files.get(path);
    if (!bytes) return null;
    return {
      statusCode: 200,
      headers: new Headers(),
      stream: new Response(new Uint8Array(bytes)).body!,
      blob: {
        ...metadata(path),
        cacheControl: "",
        uploadedAt: new Date(),
        size: bytes.length,
      },
    };
  },
  async del(path) {
    calls.push("delete");
    assert.ok(typeof path === "string" && files.delete(path));
  },
});

const admins = new Set(["user_a", "user_b"]);
function session(id: string | null, storage: PhotoStore = store) {
  return createPhotos(db, storage, async () => id, admins);
}
const alice = session("user_a");
const bob = session("user_b");
const display = session(null);
const legacyKey = randomUUID();
const legacyRow = {
  id: 1,
  user_id: "user_a",
  key: legacyKey,
  url: "https://legacy.invalid/example",
  is_active: true,
};

function jpegFile(bytes: Uint8Array, type = "image/jpeg") {
  return new File([new Uint8Array(bytes)], "original.jpg", { type });
}

let tiny: File;
before(async () => {
  await client.exec(
    "CREATE TABLE images(id serial, user_id text, key text, url text, is_active boolean)",
  );
  await client.query(
    "INSERT INTO images VALUES ($1,$2,$3,$4,$5)",
    Object.values(legacyRow),
  );
  await client.exec(readFileSync("db/private-photos.sql", "utf8"));
  await client.exec(readFileSync("db/upload-links.sql", "utf8"));
  await client.exec(readFileSync("db/family-links.sql", "utf8"));
  tiny = jpegFile(
    await sharp({
      create: { width: 3, height: 4, channels: 3, background: "blue" },
    })
      .jpeg()
      .toBuffer(),
  );
});
beforeEach(async () => {
  delete process.env.FAMILY_UPLOAD_UNLIMITED_UNTIL;
  await client.exec(
    "TRUNCATE private_photos, photo_devices, photo_upload_links, photo_family_links",
  );
  files.clear();
  calls.length = 0;
});
after(async () => {
  await client.close();
});

async function grant(owner = "user_a", scope = "photo:read-active") {
  const token = randomBytes(32).toString("hex");
  const [device] = await db
    .insert(devices)
    .values({
      ownerId: owner,
      scope,
      tokenHash: createHash("sha256").update(token).digest("hex"),
    })
    .returning({ id: devices.id });
  const request = new Request("https://fixture.invalid/", {
    headers: { authorization: `Bearer ${token}` },
  });
  return { ...device, request };
}

async function uploaded(service = alice) {
  assert.equal(await service.upload(tiny), true);
  return (await service.dashboard())!.at(-1)!.id;
}

async function checkJpeg(response: Response, id: string) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("location"), null);
  const path = [...files.keys()].find((name) => name.endsWith(`/${id}.jpg`))!;
  assert.match(path, /^photos\/[0-9a-f]{64}\/[0-9a-f-]{36}\.jpg$/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(bytes, files.get(path));
  assert.equal((await sharp(bytes).metadata()).format, "jpeg");
}

test("tiny upload, private admin read, activation and scoped delete", async () => {
  const id = await uploaded();
  assert.deepEqual(await alice.dashboard(), [{ id, isActive: false }]);
  await checkJpeg(await alice.adminImage(id), id);
  assert.equal(await alice.activate(id), true);
  assert.deepEqual(await alice.dashboard(), [{ id, isActive: true }]);
  assert.equal(await alice.remove(id), true);
  assert.equal(files.size, 0);
  assert.equal((await alice.adminImage(id)).status, 404);
  assert.deepEqual(calls, ["put", "get", "delete"]);
});

test("no session, non-admin and empty allowlist cannot list, read or mutate", async () => {
  const id = await uploaded();
  for (const service of [
    display,
    session("ordinary"),
    createPhotos(db, store, async () => "user_a", new Set()),
  ]) {
    assert.equal(await service.dashboard(), null);
    assert.equal(await service.upload(tiny), false);
    assert.equal(await service.activate(id), false);
    assert.equal(await service.remove(id), false);
    assert.equal((await service.adminImage(id)).status, 403);
  }
  assert.deepEqual(calls, ["put"]);
});

test("another admin cannot read, activate, clear or remove a different owner's photos", async () => {
  const a = await uploaded();
  const b = await uploaded(bob);
  await alice.activate(a);
  await bob.activate(b);
  assert.equal((await bob.adminImage(a)).status, 404);
  assert.equal(await bob.activate(a), false);
  assert.equal(await bob.remove(a), false);
  assert.deepEqual(await alice.dashboard(), [{ id: a, isActive: true }]);
  assert.deepEqual(await bob.dashboard(), [{ id: b, isActive: true }]);
  assert.deepEqual(calls, ["put", "put"]);
});

test("legacy rows stay unchanged and never reach the adapter or dashboard", async () => {
  const device = await grant();
  assert.deepEqual(await alice.dashboard(), []);
  assert.equal(
    (await display.deviceImage(device.request, device.id)).status,
    404,
  );
  for (const id of ["1", legacyKey, legacyRow.url]) {
    assert.equal((await alice.adminImage(id)).status, 404);
    assert.equal(await alice.activate(id), false);
    assert.equal(await alice.remove(id), false);
  }
  assert.deepEqual(calls, []);
  const id = await uploaded();
  await alice.activate(id);
  await alice.remove(id);
  assert.deepEqual((await client.query("SELECT * FROM images")).rows, [
    legacyRow,
  ]);
});

test("reject empty, oversized, corrupt, mislabelled or over-dimensioned images before storage", async () => {
  const png = await sharp(await tiny.arrayBuffer())
    .png()
    .toBuffer();
  const wide = await sharp({
    create: { width: MAX_EDGE + 1, height: 2, channels: 3, background: "red" },
  })
    .jpeg()
    .toBuffer();
  for (const file of [
    jpegFile(Buffer.alloc(0)),
    jpegFile(Buffer.alloc(MAX_JPEG_BYTES + 1)),
    jpegFile(Buffer.from([255, 216, 255, 0])),
    jpegFile(png),
    jpegFile(png, "image/png"),
    jpegFile(wide),
  ]) {
    assert.equal(await alice.upload(file), false);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(await alice.dashboard(), []);
});

test("read-only device gets only its owner's active image, rotating by day without writes", async () => {
  const first = await uploaded();
  const other = await uploaded(bob);
  const second = await uploaded();
  await bob.activate(other);
  const device = await grant();
  const read = () => display.deviceImage(device.request, device.id);
  assert.equal((await read()).status, 404);
  await alice.activate(first);
  await checkJpeg(await read(), first);
  for (const [days, id] of [
    [1, second],
    [2, first],
  ] as const) {
    await db
      .update(photos)
      .set({ activatedAt: new Date(Date.now() - days * 86_400_000) })
      .where(eq(photos.id, first));
    const before = await db.select().from(photos).orderBy(photos.id);
    await checkJpeg(await read(), id);
    assert.deepEqual(await db.select().from(photos).orderBy(photos.id), before);
    assert.equal(
      (await alice.dashboard())!.find((row) => row.isActive)?.id,
      id,
    );
  }
  await alice.activate(second);
  await checkJpeg(await read(), second);
});

test("device requires bearer, matching device, allowed owner, exact scope and live grant", async () => {
  const id = await uploaded();
  await alice.activate(id);
  const a = await grant();
  const b = await grant("user_b");
  const wrongScope = await grant("user_a", "other");
  const removedOwner = await grant("ordinary");
  const noAuth = new Request("https://fixture.invalid/");
  for (const [request, deviceId] of [
    [noAuth, a.id],
    [a.request, b.id],
    [b.request, a.id],
    [a.request, "user_a"],
    [wrongScope.request, wrongScope.id],
    [removedOwner.request, removedOwner.id],
  ] as const) {
    const response = await alice.deviceImage(request, deviceId);
    assert.equal(response.status, 401);
    assert.equal(response.body, null);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  assert.deepEqual(calls, ["put"]);
  await checkJpeg(await display.deviceImage(a.request, a.id), id);
  await db
    .update(devices)
    .set({ revokedAt: new Date() })
    .where(eq(devices.id, a.id));
  assert.equal((await display.deviceImage(a.request, a.id)).status, 401);
  assert.deepEqual(calls, ["put", "get"]);
});

test("storage errors do not create metadata, remove retryable rows or reveal details", async () => {
  async function unavailable(): Promise<never> {
    throw new Error("fixture error");
  }
  const failed = session("user_a", {
    put: unavailable,
    delete: unavailable,
    get: unavailable,
  });
  await assert.rejects(failed.upload(tiny));
  assert.deepEqual(await alice.dashboard(), []);
  const id = await uploaded();
  await assert.rejects(failed.remove(id));
  assert.deepEqual(await alice.dashboard(), [{ id, isActive: false }]);
  const response = await failed.adminImage(id);
  assert.equal(response.status, 503);
  assert.equal(response.body, null);
  files.clear();
  assert.equal((await alice.adminImage(id)).status, 404);
});

test("failed metadata insert compensates only the new upload", async () => {
  const previous = await uploaded();
  await client.exec(
    "ALTER TABLE private_photos ADD CONSTRAINT fixture_fail CHECK (false) NOT VALID",
  );
  try {
    await assert.rejects(alice.upload(tiny));
    assert.deepEqual(calls, ["put", "put", "delete"]);
    assert.equal(files.size, 1);
    await checkJpeg(await alice.adminImage(previous), previous);
  } finally {
    await client.exec(
      "ALTER TABLE private_photos DROP CONSTRAINT fixture_fail",
    );
  }
});

test("album manifest is ordered, owner-scoped, read-only and follows activation", async () => {
  const first = await uploaded();
  const foreign = await uploaded(bob);
  const second = await uploaded();
  await db
    .update(photos)
    .set({ createdAt: new Date(0) })
    .where(eq(photos.id, first));
  const device = await grant("user_a", "photo:read-album");
  const manifest = () => display.deviceAlbum(device.request, device.id);
  const before = await db.select().from(photos).orderBy(photos.id);
  calls.length = 0;
  let response = await manifest();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), {
    version: 1,
    activeId: null,
    photos: [first, second],
  });
  assert.deepEqual(await db.select().from(photos).orderBy(photos.id), before);
  assert.equal(await alice.activate(first), true);
  await db
    .update(photos)
    .set({ activatedAt: new Date(Date.now() - 86_400_000) })
    .where(eq(photos.id, first));
  response = await manifest();
  assert.deepEqual(await response.json(), {
    version: 1,
    activeId: second,
    photos: [first, second],
  });
  assert.deepEqual(calls, []);
  await checkJpeg(await display.deviceImage(device.request, device.id), second);
  const download = await display.deviceAlbumPhoto(
    device.request,
    device.id,
    first,
  );
  const bytes = Buffer.from(await download.clone().arrayBuffer());
  assert.equal(download.headers.get("content-length"), String(bytes.length));
  assert.equal(
    download.headers.get("x-photo-sha256"),
    createHash("sha256").update(bytes).digest("hex"),
  );
  await checkJpeg(download, first);
  assert.equal(
    (await display.deviceAlbumPhoto(device.request, device.id, foreign)).status,
    404,
  );
  assert.equal(
    (await display.deviceAlbumPhoto(device.request, device.id, "../secret"))
      .status,
    404,
  );
  await alice.remove(first);
  assert.equal(
    (await display.deviceAlbumPhoto(device.request, device.id, first)).status,
    404,
  );
  assert.deepEqual(await (await manifest()).json(), {
    version: 1,
    activeId: null,
    photos: [second],
  });
  await alice.remove(second);
  assert.deepEqual(await (await manifest()).json(), {
    version: 1,
    activeId: null,
    photos: [],
  });
});

test("album permissions require explicit read-album scope and are checked per request", async () => {
  const id = await uploaded();
  const old = await grant();
  const device = await grant("user_a", "photo:read-album");
  const other = await grant("user_b", "photo:read-album");
  const disallowed = await grant("ordinary", "photo:read-album");
  const read = async (request: Request, deviceId: string, status: number) => {
    const manifest = await display.deviceAlbum(request, deviceId);
    const image = await display.deviceAlbumPhoto(request, deviceId, id);
    assert.equal(manifest.status, status);
    assert.equal(image.status, status);
    assert.equal(manifest.body, null);
    assert.equal(image.body, null);
  };
  await read(old.request, old.id, 403);
  await read(device.request, other.id, 401);
  await read(disallowed.request, disallowed.id, 401);
  await read(new Request("https://fixture.invalid"), device.id, 401);
  assert.equal(
    (await display.deviceAlbumPhoto(other.request, other.id, id)).status,
    404,
  );
  await db
    .update(devices)
    .set({ revokedAt: new Date() })
    .where(eq(devices.id, device.id));
  await read(device.request, device.id, 401);
  assert.deepEqual(calls, ["put"]);
});

test("oversized manifest fails closed and oversized storage download is bounded", async () => {
  const id = await uploaded();
  const device = await grant("user_a", "photo:read-album");
  await db.insert(photos).values(
    Array.from({ length: 1000 }, () => ({
      id: randomUUID(),
      ownerId: "user_a",
    })),
  );
  assert.equal(
    (await display.deviceAlbum(device.request, device.id)).status,
    413,
  );
  const path = [...files.keys()][0];
  files.set(path, Buffer.alloc(MAX_JPEG_BYTES + 1));
  assert.equal(
    (await display.deviceAlbumPhoto(device.request, device.id, id)).status,
    503,
  );
  files.clear();
  assert.equal(
    (await display.deviceAlbumPhoto(device.request, device.id, id)).status,
    404,
  );
});

function guest(id: string | null, storage: PhotoStore = store) {
  return createGuestUploads(db, storage, async () => id, admins);
}
const aliceLinks = guest("user_a");
const bobLinks = guest("user_b");
const publicUploads = guest(null);
function guestRequest(token: string, body?: BodyInit, extra: HeadersInit = {}) {
  return new Request("https://fixture.invalid/api/guest-upload?owner=user_b", {
    method: body ? "POST" : "HEAD",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "image/jpeg",
      ...extra,
    },
    ...(body ? { body, duplex: "half" } : {}),
  } as RequestInit & { duplex?: "half" });
}

test("only admins can create a single revocable link; store only token hashes", async () => {
  assert.equal(await publicUploads.generateLink(), null);
  assert.equal(await guest("ordinary").generateLink(), null);
  assert.equal(await publicUploads.currentLink(), null);
  assert.equal(await publicUploads.revokeLink(), false);
  assert.deepEqual(await aliceLinks.currentLink(), { active: false });
  const token = (await aliceLinks.generateLink())!;
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(await aliceLinks.generateLink(), null);
  const [row] = await db.select().from(uploadLinks);
  assert.equal(row.tokenHash, createHash("sha256").update(token).digest("hex"));
  assert.equal(row.ownerId, "user_a");
  const current = await aliceLinks.currentLink();
  assert.equal(current?.active, true);
  assert.ok(!JSON.stringify(current).includes(token));
  assert.ok(!JSON.stringify(current).includes(row.tokenHash));
  assert.deepEqual(await bobLinks.currentLink(), { active: false });
  await bobLinks.revokeLink();
  assert.equal((await publicUploads.check(guestRequest(token))).status, 204);
  const response = await publicUploads.check(guestRequest("0".repeat(64)));
  assert.equal(response.status, 401);
  assert.equal(response.body, null);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("guest link writes only to its own album, never grants read or device access", async () => {
  const first = await uploaded();
  await alice.activate(first);
  const device = await grant("user_a", "photo:read-album");
  const token = (await aliceLinks.generateLink())!;
  const other = (await bobLinks.generateLink())!;
  const jpeg = new Uint8Array(await tiny.arrayBuffer());
  assert.equal(
    (await publicUploads.upload(guestRequest(token, jpeg))).status,
    204,
  );
  assert.equal(
    (await publicUploads.upload(guestRequest(other, jpeg))).status,
    204,
  );
  const a = (await alice.dashboard())!;
  const b = (await bob.dashboard())!;
  assert.equal(a.length, 2);
  assert.equal(b.length, 1);
  assert.equal(a.find((row) => row.isActive)?.id, first);
  assert.equal(b[0].isActive, false);
  assert.equal((await publicUploads.check(device.request)).status, 401);
  assert.equal((await display.adminImage(a[0].id)).status, 403);
  assert.equal(
    (await display.deviceAlbum(guestRequest(token), device.id)).status,
    401,
  );
  assert.equal(
    (await display.deviceAlbumPhoto(guestRequest(token), device.id, a[0].id))
      .status,
    401,
  );
  const manifest = await display.deviceAlbum(device.request, device.id);
  assert.deepEqual(
    new Set((await manifest.json()).photos),
    new Set(a.map((row) => row.id)),
  );
  assert.equal(
    (await publicUploads.upload(guestRequest("f".repeat(64), jpeg))).status,
    401,
  );
  assert.equal(files.size, 3);
});

test("revocation blocks previous codes and preserves today's attempt quota on replacement", async () => {
  const token = (await aliceLinks.generateLink())!;
  const body = new Uint8Array(await tiny.arrayBuffer());
  assert.equal(
    (await publicUploads.upload(guestRequest(token, body))).status,
    204,
  );
  assert.equal(await aliceLinks.revokeLink(), true);
  assert.equal((await publicUploads.check(guestRequest(token))).status, 401);
  assert.equal(
    (await publicUploads.upload(guestRequest(token, body))).status,
    401,
  );
  const replacement = (await aliceLinks.generateLink())!;
  assert.notEqual(replacement, token);
  const info = await aliceLinks.currentLink();
  assert.ok(info?.active);
  assert.equal(info.todayRemaining, LINK_DAILY_ATTEMPTS - 1);
  assert.equal(info.remaining, LINK_TOTAL_ATTEMPTS);
  assert.equal(
    (await publicUploads.upload(guestRequest(replacement, body))).status,
    204,
  );
  assert.equal(files.size, 2);
});

test("durable daily/lifetime limits serialize simultaneous uploads and reset only UTC day", async () => {
  const token = (await aliceLinks.generateLink())!;
  await db
    .update(uploadLinks)
    .set({ attemptsDay: LINK_DAILY_ATTEMPTS - 1 })
    .where(eq(uploadLinks.ownerId, "user_a"));
  const body = new Uint8Array(await tiny.arrayBuffer());
  const statuses = await Promise.all([
    publicUploads.upload(guestRequest(token, body)),
    publicUploads.upload(guestRequest(token, body)),
  ]);
  assert.deepEqual(statuses.map((r) => r.status).sort(), [204, 429]);
  assert.equal((await publicUploads.check(guestRequest(token))).status, 429);
  assert.equal(files.size, 1);
  await db
    .update(uploadLinks)
    .set({ day: "2000-01-01", attemptsDay: LINK_DAILY_ATTEMPTS })
    .where(eq(uploadLinks.ownerId, "user_a"));
  assert.equal(
    (await publicUploads.upload(guestRequest(token, body))).status,
    204,
  );
  const [row] = await db.select().from(uploadLinks);
  assert.equal(row.attemptsDay, 1);
  await db
    .update(uploadLinks)
    .set({ attemptsTotal: LINK_TOTAL_ATTEMPTS })
    .where(eq(uploadLinks.ownerId, "user_a"));
  assert.equal(
    (await publicUploads.upload(guestRequest(token, body))).status,
    429,
  );
  assert.equal(files.size, 2);
});

test("invalid images and oversized streams never reach private storage", async () => {
  const token = (await aliceLinks.generateLink())!;
  const bytes = new Uint8Array(await tiny.arrayBuffer());
  assert.equal(
    (
      await publicUploads.upload(
        guestRequest(token, bytes, { "content-type": "image/png" }),
      )
    ).status,
    415,
  );
  assert.equal(
    (
      await publicUploads.upload(
        guestRequest(token, bytes, {
          "content-length": String(MAX_JPEG_BYTES + 1),
        }),
      )
    ).status,
    413,
  );
  const png = new Uint8Array(await sharp(bytes).png().toBuffer());
  for (const bad of [
    png,
    new Uint8Array([0xff, 0xd8, 0xff]),
    new Uint8Array(MAX_JPEG_BYTES + 1),
  ]) {
    assert.equal(
      (await publicUploads.upload(guestRequest(token, bad))).status,
      400,
    );
  }
  assert.equal(files.size, 0);
  const [row] = await db.select().from(uploadLinks);
  assert.equal(row.attemptsTotal, 3);
});

test("revoke during request-body read prevents publication after reservation", async () => {
  const token = (await aliceLinks.generateLink())!;
  const bytes = new Uint8Array(await tiny.arrayBuffer());
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        await aliceLinks.revokeLink();
        controller.enqueue(bytes);
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const reply = await publicUploads.upload(guestRequest(token, body));
  assert.equal(reply.status, 401);
  assert.equal(files.size, 0);
  assert.deepEqual(await alice.dashboard(), []);
});

test("guest upload refuses an overfull owner album and compensates failed insert", async () => {
  const token = (await aliceLinks.generateLink())!;
  const body = new Uint8Array(await tiny.arrayBuffer());
  await db.insert(photos).values(
    Array.from({ length: 1000 }, () => ({
      id: randomUUID(),
      ownerId: "user_a",
    })),
  );
  assert.equal(
    (await publicUploads.upload(guestRequest(token, body))).status,
    429,
  );
  assert.equal(files.size, 0);
  await client.exec("TRUNCATE private_photos");
  await client.exec(
    "ALTER TABLE private_photos ADD CONSTRAINT guest_insert_failure CHECK (false) NOT VALID",
  );
  try {
    assert.equal(
      (await publicUploads.upload(guestRequest(token, body))).status,
      503,
    );
    assert.equal(files.size, 0);
  } finally {
    await client.exec(
      "ALTER TABLE private_photos DROP CONSTRAINT guest_insert_failure",
    );
  }
});

test("concurrent admin and guest publication cannot overfill the frame album", async () => {
  const token = (await aliceLinks.generateLink())!;
  await db
    .insert(photos)
    .values(
      Array.from({ length: 999 }, () => ({
        id: randomUUID(),
        ownerId: "user_a",
      })),
    );
  const jpeg = new Uint8Array(await tiny.arrayBuffer());
  const [adminResult, guestResult] = await Promise.all([
    alice.upload(tiny),
    publicUploads.upload(guestRequest(token, jpeg)),
  ]);
  assert.equal(Number(adminResult) + Number(guestResult.status === 204), 1);
  assert.equal((await alice.dashboard())!.length, 1000);
  assert.equal(files.size, 1);
});

function family(id: string | null, allowed = admins) {
  return createGuestUploads(db, store, async () => id, allowed, familyLinks);
}
const ownerLinks = family("user_a");
const visitor = family(null);

function albumRequest(token?: string, body?: BodyInit) {
  return new Request("https://fixture.invalid/api/guest-album?owner=user_b", {
    method: body ? "POST" : "GET",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": "image/jpeg",
    },
    body,
  });
}

test("only a current family grant can list, fetch bytes or contribute through the album", async () => {
  const id = await uploaded();
  for (const denied of [visitor, family("ordinary")]) {
    assert.equal(await denied.generateLink(), null);
    assert.equal(await denied.revokeLink(), false);
    assert.equal(await denied.currentLink(), null);
  }
  const uploadOnly = (await aliceLinks.generateLink())!;
  const token = (await ownerLinks.generateLink())!;
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(await ownerLinks.generateLink(), null);
  const [row] = await db.select().from(familyLinks);
  assert.equal(row.tokenHash, createHash("sha256").update(token).digest("hex"));
  assert.equal(JSON.stringify(row).includes(token), false);
  assert.equal((await publicUploads.check(albumRequest(token))).status, 401);
  const device = await grant("user_a", "photo:read-album");
  assert.equal(
    (await display.deviceAlbum(albumRequest(token), device.id)).status,
    401,
  );
  assert.equal((await display.familyAlbum(device.request)).status, 401);
  assert.equal((await display.familyPhoto(device.request, id)).status, 401);

  async function checkDenied(value?: string) {
    for (const response of [
      await display.familyAlbum(albumRequest(value)),
      await display.familyPhoto(albumRequest(value), id),
      await visitor.upload(albumRequest(value, tiny)),
    ]) {
      assert.equal(response.status, 401);
      assert.equal(response.body, null);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
    }
  }
  for (const value of [
    undefined,
    "invalid",
    "0".repeat(64),
    row.tokenHash,
    uploadOnly,
  ])
    await checkDenied(value);

  const removed = new Set(["user_b"]);
  const restricted = createPhotos(db, store, async () => null, removed);
  assert.equal((await restricted.familyAlbum(albumRequest(token))).status, 401);
  assert.equal(
    (await restricted.familyPhoto(albumRequest(token), id)).status,
    401,
  );
  assert.equal(
    (await family(null, removed).upload(albumRequest(token, tiny))).status,
    401,
  );
  await family("user_b").revokeLink();
  assert.equal((await display.familyAlbum(albumRequest(token))).status, 200);
  await ownerLinks.revokeLink();
  await checkDenied(token);
  const next = (await ownerLinks.generateLink())!;
  assert.notEqual(token, next);
  await checkDenied(token);
  assert.deepEqual(calls, ["put"]);
  await checkJpeg(await display.familyPhoto(albumRequest(next), id), id);
  assert.equal(
    (await publicUploads.upload(guestRequest(uploadOnly, tiny))).status,
    204,
  );
});

test("family reads and uploads use only the grant owner, with no activation or guest metadata", async () => {
  const foreign = await uploaded(bob);
  const token = (await ownerLinks.generateLink())!;
  const request = albumRequest(token);
  const manifest = async () => {
    const response = await display.familyAlbum(request);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("location"), null);
    return response.json();
  };
  assert.deepEqual(await manifest(), { photos: [] });
  const first = await uploaded();
  await alice.activate(first);
  calls.length = 0;
  assert.deepEqual(await manifest(), { photos: [first] });
  for (const id of [foreign, randomUUID(), "../secret"]) {
    const result = await display.familyPhoto(request, id);
    assert.equal(result.status, 404);
    assert.equal(result.body, null);
  }
  assert.deepEqual(calls, []);
  await checkJpeg(await display.familyPhoto(request, first), first);
  const upload = await visitor.upload(albumRequest(token, tiny));
  assert.equal(upload.status, 204);
  assert.equal(upload.body, null);
  const added = (await alice.dashboard())![1].id;
  assert.deepEqual(await manifest(), { photos: [added, first] });
  await checkJpeg(await display.familyPhoto(request, added), added);
  assert.equal(await display.remove(added), false);
  assert.equal(await display.activate(added), false);
  assert.deepEqual(await alice.dashboard(), [
    { id: first, isActive: true },
    { id: added, isActive: false },
  ]);
  assert.deepEqual(await bob.dashboard(), [{ id: foreign, isActive: false }]);
  await alice.remove(first);
  assert.equal((await display.familyPhoto(request, first)).status, 404);
  assert.deepEqual(await manifest(), { photos: [added] });
});

test("family upload limits survive rotation without blocking viewing or changing upload-only quotas", async () => {
  const id = await uploaded();
  const token = (await ownerLinks.generateLink())!;
  await aliceLinks.generateLink();
  await db.update(familyLinks).set({ attemptsDay: LINK_DAILY_ATTEMPTS - 1 });
  assert.equal(
    (await visitor.upload(albumRequest(token, "corrupt"))).status,
    400,
  );
  await ownerLinks.revokeLink();
  const next = (await ownerLinks.generateLink())!;
  assert.equal((await visitor.upload(albumRequest(next, tiny))).status, 429);
  assert.equal((await display.familyAlbum(albumRequest(next))).status, 200);
  await checkJpeg(await display.familyPhoto(albumRequest(next), id), id);
  assert.deepEqual(calls, ["put", "get"]);
  const [original] = await db.select().from(uploadLinks);
  assert.equal(original.attemptsDay, 0);
});

test("missing family migration fails closed and leaves existing links working", async () => {
  const token = (await aliceLinks.generateLink())!;
  await client.exec(
    "ALTER TABLE photo_family_links RENAME TO pending_migration",
  );
  try {
    const request = albumRequest(token);
    assert.equal((await display.familyAlbum(request)).status, 503);
    assert.equal(
      (await display.familyPhoto(request, randomUUID())).status,
      503,
    );
    assert.equal((await visitor.upload(albumRequest(token, tiny))).status, 503);
    assert.equal(
      (await publicUploads.upload(guestRequest(token, tiny))).status,
      204,
    );
    assert.equal((await alice.dashboard())?.length, 1);
  } finally {
    await client.exec(
      "ALTER TABLE pending_migration RENAME TO photo_family_links",
    );
  }
});

test("the printed family QR keeps uploading past 500 with the daily limit in force", async () => {
  const token = (await ownerLinks.generateLink())!;
  await db.update(familyLinks).set({ attemptsTotal: 500, attemptsDay: 49 });
  const check = () => visitor.check(guestRequest(token));
  assert.equal((await check()).status, 204);
  assert.equal((await visitor.upload(albumRequest(token, tiny))).status, 204);
  assert.equal((await check()).status, 429);
  assert.equal((await visitor.upload(albumRequest(token, tiny))).status, 429);
  const info = await ownerLinks.currentLink();
  assert.ok(info?.active);
  assert.equal(info.remaining, null);
  assert.equal(info.todayRemaining, 0);
  assert.equal(info.unlimitedUntil, null);
  const [row] = await db.select().from(familyLinks);
  assert.equal(row.attemptsTotal, 501);
  assert.equal(row.tokenHash, createHash("sha256").update(token).digest("hex"));
});

test("the daily limit resumes at the UTC instant, even after many family attempts", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2030-01-01T11:59:59Z"),
  });
  const token = (await ownerLinks.generateLink())!;
  await db.update(familyLinks).set({ attemptsTotal: 2100, attemptsDay: 1500 });
  const check = () => visitor.check(guestRequest(token));
  for (const value of [
    "",
    "tomorrow",
    "2030-01-01T11:59:58Z",
    "2031-01-01",
    "2031-02-29T12:00:00Z",
    "2031-01-01T12:00:00",
    "2031-01-01T12:00:00+02:00",
    "2031-01-01T24:00:00Z",
  ]) {
    process.env.FAMILY_UPLOAD_UNLIMITED_UNTIL = value;
    assert.equal((await check()).status, 429, value);
    assert.equal(
      (await visitor.upload(albumRequest(token, tiny))).status,
      429,
      value,
    );
  }
  process.env.FAMILY_UPLOAD_UNLIMITED_UNTIL = "2030-01-01T12:00:00Z";
  const active = await ownerLinks.currentLink();
  assert.ok(active?.active);
  assert.equal(active.remaining, null);
  assert.equal(active.todayRemaining, null);
  assert.equal(active.unlimitedUntil, "2030-01-01T12:00:00.000Z");
  assert.equal((await check()).status, 204);
  assert.equal((await visitor.upload(albumRequest(token, "bad"))).status, 400);
  assert.equal((await visitor.upload(albumRequest(token, tiny))).status, 204);
  const [row] = await db.select().from(familyLinks);
  assert.equal(row.attemptsDay, 1502);
  assert.equal(row.attemptsTotal, 2102);

  t.mock.timers.tick(1000);
  assert.equal((await check()).status, 429);
  assert.equal((await visitor.upload(albumRequest(token, tiny))).status, 429);
  const expired = await ownerLinks.currentLink();
  assert.ok(expired?.active);
  assert.equal(expired.todayRemaining, 0);
  assert.equal(expired.unlimitedUntil, null);
  assert.equal((await display.familyAlbum(albumRequest(token))).status, 200);
  t.mock.timers.tick(12 * 60 * 60 * 1000);
  assert.equal((await check()).status, 204);
  assert.equal((await visitor.upload(albumRequest(token, tiny))).status, 204);
  const reset = await ownerLinks.currentLink();
  assert.ok(reset?.active);
  assert.equal(reset.todayRemaining, 49);
});

test("preloading preserves upload-only limits, authorization, validation and album capacity", async () => {
  process.env.FAMILY_UPLOAD_UNLIMITED_UNTIL = "2099-01-01T00:00:00.000Z";
  const token = (await ownerLinks.generateLink())!;
  const old = (await aliceLinks.generateLink())!;
  for (const limits of [
    { attemptsDay: 50, attemptsTotal: 50 },
    { attemptsDay: 0, attemptsTotal: 500 },
  ]) {
    await db.update(uploadLinks).set(limits);
    assert.equal((await publicUploads.check(guestRequest(old))).status, 429);
    assert.equal(
      (await publicUploads.upload(guestRequest(old, tiny))).status,
      429,
    );
    const info = await aliceLinks.currentLink();
    assert.ok(info?.active);
    assert.equal(info.remaining, 500 - limits.attemptsTotal);
    assert.equal(info.todayRemaining, 50 - limits.attemptsDay);
  }
  await db.update(familyLinks).set({ attemptsDay: 100, attemptsTotal: 800 });
  assert.equal((await visitor.upload(albumRequest(old, tiny))).status, 401);
  assert.equal((await visitor.check(guestRequest(old))).status, 401);
  assert.equal(
    (
      await visitor.upload(
        albumRequest(token, new Uint8Array(MAX_JPEG_BYTES + 1)),
      )
    ).status,
    400,
  );
  await db.insert(photos).values(
    Array.from({ length: 1000 }, () => ({
      id: randomUUID(),
      ownerId: "user_a",
    })),
  );
  assert.equal((await visitor.check(guestRequest(token))).status, 429);
  assert.equal((await visitor.upload(albumRequest(token, tiny))).status, 429);
  assert.equal((await display.familyAlbum(albumRequest(token))).status, 200);
  await ownerLinks.revokeLink();
  assert.equal((await visitor.check(guestRequest(token))).status, 401);
  assert.equal((await visitor.upload(albumRequest(token, tiny))).status, 401);
  assert.equal((await display.familyAlbum(albumRequest(token))).status, 401);
  assert.deepEqual(calls, []);
});
