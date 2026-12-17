# Daily Photo

Clerk admins crop and select private photos for an ePaper display.

## Server configuration

- Keep the existing Clerk configuration. `CLERK_ADMIN_USER_IDS` is a server-only, comma-separated allowlist of exact Clerk user IDs. An empty list denies everyone. Each admin manages only their own photos.
- `POSTGRES_URL` must point to an isolated database for testing. [The additive migration](db/private-photos.sql) creates `private_photos` and `photo_devices`. The app never reads or changes the legacy `images` rows or their UploadThing objects. Previously shared links remain outside this app's control.
- Use a [private Vercel Blob store](https://vercel.com/docs/vercel-blob/private-storage) with server-side [SDK authentication](https://vercel.com/docs/vercel-blob/using-blob-sdk). Keep credentials out of the client and device. The server derives immutable paths from the owner's hash and a generated photo UUID.

Uploads are cropped in the browser. The server accepts a JPEG up to 768 KiB and 1600 pixels per side, decodes it, strips metadata and checks the encoded size again. The dashboard loads bytes from `GET /api/images/<photo-uuid>` with the admin's session.

## Device HTTP contract

The display requests `GET /api/photo/<device-uuid>` over HTTPS with `Authorization: Bearer <device-token>`. It receives a JPEG directly. The old user-ID request and JSON URL response are retired. Invalid or revoked credentials return 401. No active photo returns 404.

Each device needs its own random 32-byte token encoded as 64 lowercase hex characters. Provision it outside the app. Store only the lowercase hex SHA-256 digest of the **encoded token text** in `photo_devices.token_hash`. Bind the row to the admin's Clerk ID in `owner_id` and set `scope` to `photo:read-active`. Give the display its generated device UUID and the original token. Keep tokens out of URLs and logs. Setting that row's `revoked_at` disables the next request.

Use **Set Active** to start a cycle. The device and dashboard count full 24-hour intervals since selection and wrap through that owner's current photos in upload order. Reads never update the database. Deleting the selected starting photo ends the cycle until another selection.

## Local checks

Run `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm lint` and `pnpm exec tsc --noEmit`. Tests run the SQL migration in in-memory PostgreSQL (PGlite) with fixture identities and a mock SDK. They require no external services or credentials. Use fixture settings for `pnpm build`. Keep the shared preview database out of testing.
