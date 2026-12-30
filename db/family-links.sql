-- Additive view + upload grants. Upload-only links are not read or changed.
BEGIN;
CREATE TABLE photo_family_links (
  owner_id text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  attempts_total integer NOT NULL DEFAULT 0 CHECK (attempts_total >= 0),
  day text NOT NULL,
  attempts_day integer NOT NULL DEFAULT 0 CHECK (attempts_day >= 0)
);
COMMIT;
