-- Additive migration. The original images table is intentionally untouched.
BEGIN;
CREATE TABLE private_photos (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz
);
CREATE INDEX private_photos_order ON private_photos (owner_id, created_at, id);
CREATE UNIQUE INDEX private_photos_one_anchor ON private_photos (owner_id)
  WHERE activated_at IS NOT NULL;

CREATE TABLE photo_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  scope text NOT NULL,
  revoked_at timestamptz
);
COMMIT;
