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
