# Daily Photo

Clerk admins crop and select private photos for an ePaper display.

## Device HTTP contract

The display requests `GET /api/photo/<device-uuid>` over HTTPS with `Authorization: Bearer <device-token>`. It receives a JPEG directly. The old user-ID request and JSON URL response are retired. Invalid or revoked credentials return 401. No active photo returns 404.

Each device needs its own random 32-byte token encoded as 64 lowercase hex characters. Provision it outside the app. Store only the lowercase hex SHA-256 digest of the **encoded token text** in `photo_devices.token_hash`. Bind the row to the admin's Clerk ID in `owner_id` and set `scope` to `photo:read-active`. Give the display its generated device UUID and the original token. Keep tokens out of URLs and logs. Setting that row's `revoked_at` disables the next request.

Use **Set Active** to start a cycle. The device and dashboard count full 24-hour intervals since selection and wrap through that owner's current photos in upload order. Reads never update the database. Deleting the selected starting photo ends the cycle until another selection.

## Local checks

Run `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm lint` and `pnpm exec tsc --noEmit`. Tests run the SQL migration in in-memory PostgreSQL (PGlite) with fixture identities and a mock SDK. They require no external services or credentials. Use fixture settings for `pnpm build`. Keep the shared preview database out of testing.

## Offline album sync (opt-in grant)

Provision the same device grant with scope `photo:read-album` instead of
`photo:read-active`. Either scope still supports the active JPEG endpoint.
An existing active-only grant cannot list or download other photos; upgrade
only the intended device grant after reviewing that broader read-only access.

`GET /api/photo/<device-uuid>/album` uses the same Bearer header and returns
private, non-cacheable JSON, e.g.:

```json
{"version":1,"activeId":null,"photos":[]}
```

`photos` contains that owner's immutable photo UUIDs in upload order.
`activeId` is the same daily selection as the existing endpoint (null if
no cycle has been started). The manifest performs no Blob reads and includes
no owner identifiers or storage URLs. Up to 1,000 photos are supported;
larger albums return 413, never a truncated manifest.

`GET /api/photo/<device-uuid>/album/<photo-uuid>` returns a private JPEG
with `Content-Length` and `X-Photo-SHA256` (lowercase hexadecimal SHA-256
of the exact bytes). Devices can reuse verified copies because uploads
have new UUIDs and are never overwritten. Both routes independently
authenticate every request: invalid, revoked or disallowed grants return
401, an active-only grant returns 403, and unknown/deleted/foreign photos
return 404. Storage errors return 503. No DB migration is required.
Deletion or revocation cannot recall an offline device's already-downloaded
copies or erase the persistent e-paper image; the viewer reconciles its
private cache on its next authorized manifest or explicit denial.

## Guest QR uploads

Apply the additive `db/upload-links.sql` migration to the intended database
before deploying this feature. Existing photos and device grants are untouched.
Admin/sign-in and frame APIs continue to work even if the migration has not yet
been applied; creating an upload link will be unavailable until it is.

An authorized dashboard admin can generate one upload-only link, copy it or
download a printable QR PNG. Save the QR or link when it is generated: only the
SHA-256 hash is stored, so a lost QR must be revoked and replaced. Anyone with
the code can upload photos to that owner's private album, not read, delete,
activate or manage photos. Revoke the link to disable all printed/shared
copies; already-uploaded photos remain. Do not share the QR publicly.

The capability is a random 32-byte token in the URL fragment (`/upload#…`),
not a query string or path. The guest page removes the fragment after reading
it and sends it only as a Bearer header to the same-origin upload endpoint.
The guest page needs no Clerk session; no third-party QR renderer is used.
Reloading the upload-only page requires reopening the original link. Guest
uploads use the same private JPEG validation/storage and 3:5 portrait crop
as admin uploads.
New photos join the existing album rotation; Set Active behavior is unchanged.

There are durable per-link limits of 50 authorized upload attempts per UTC day
and 500 per link, including corrupt images and storage failures. Therefore a
shared link cannot cause unbounded storage growth. Replacement links retain
today's attempt count. Both admin and guest uploads stop at 1,000 photos in the owner's album.
The API accepts at most 768 KiB of JPEG data and validates dimensions before
storing. HTTP headers and response bodies never expose a token, storage URL,
owner identity, or photo list. Configure platform-level abuse controls if the
link will be shared widely; unauthorized requests are not subject to a
per-link quota because they cannot identify a valid link.

Rollout: test migration in an isolated test database, deploy a preview with
fixture credentials/data, then apply the production migration and deploy after
approval. Print the QR from the production site, not a protected preview.

## Family album link

The dashboard's **Family album** control generates a separate link that shows the
whole album and lets people add to it, with no sign-in. **Anyone with this link
can view every photo**, including ones added later, so send it only to people
you trust. **Upload only** still makes upload-only links.

| Link | Page | API | View photos | Add photos | Activate/delete |
| --- | --- | --- | --- | --- | --- |
| Upload-only | `/upload#…` | `/api/guest-upload` | No | Yes | No |
| Family | `/album#…` | `/api/guest-album` | Yes | Yes | No |

Each link type has its own table, and its endpoints read only that table. An
upload-only link gets no family access, and neither link works on device or
admin routes. Each owner can have one active link of each type. To replace a
link, revoke it and generate another; the other type is unaffected. Only the
hash is stored, so save the link or QR when it is generated.

- `GET /api/guest-album` returns `{"photos":["<uuid>"]}`, newest first.
- `GET /api/guest-album/<photo-uuid>` returns one private JPEG.
- `HEAD /api/guest-album` checks upload availability without consuming an
  attempt. It returns 204 when available or 429 at the daily or album limit.
- `POST /api/guest-album` adds a JPEG with the same 768 KiB limit and validation
  as upload-only links. It rechecks quota and capacity on the server.

Every request needs the Bearer token and rechecks revocation and the admin
allowlist. Responses are not cacheable and contain no owner, uploader or storage
details. The family page keeps `/album#…` in the address bar so refreshing
and copying the link work. **Treat the full URL and browser history as private.**
The fragment stays out of HTTP URLs. The app sends the token only in same-origin
Bearer headers and never saves it to cookies, localStorage or sessionStorage. Keep analytics
and third-party scripts off this route. It loads eight photos at a time.
Revoking stops new requests but cannot recall photos someone already saved or
has open.

Family links have **no lifetime attempt limit**. Existing printed QR codes
keep working without a migration or reissue, even after 500 attempts.
The default is 50 attempts per UTC day. Upload-only links still have both
their 50/day and 500 lifetime limits. The 1,000-photo limit per owner applies
to every upload. Browsing is independent of upload limits. Albums already
over 1,000 photos return 413 on listing.

### Temporarily preload family photos

Set the server-only `FAMILY_UPLOAD_UNLIMITED_UNTIL` to a future UTC timestamp
in `YYYY-MM-DDTHH:mm:ssZ` or `YYYY-MM-DDTHH:mm:ss.sssZ` format. This pauses
the daily attempt limit for **all family links** on that deployment. Missing,
invalid and expired values enforce the normal limit. Attempts still count.
At the exact cutoff, a link with 50 or more attempts that UTC day must wait
until 00:00 UTC. No scheduled job or redeploy is needed for expiry.

The owner's Family album dialog shows the cutoff or the remaining daily
attempts. Its status uses `null` for uncapped counts and zero for exhausted
counts. Reopen the dialog to refresh. The setting never overrides revocation,
owner checks, image validation or album capacity.

### First-time family album setup

Existing family albums need no database changes for preloading. For a new
installation, test in an isolated database first. Apply `db/family-links.sql`
after `db/upload-links.sql`, then deploy. Until the
migration runs, family requests with a well-formed token return 503.
Upload-only links, devices and the dashboard keep working. Generate the
shareable link from the production site after deployment.
