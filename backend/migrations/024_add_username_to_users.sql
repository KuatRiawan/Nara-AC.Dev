-- Add username column to users for staff/admin login & centralized user management
ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(80);

-- Backfill admin primary account
UPDATE users
SET username = 'admin'
WHERE lower(email) = 'admin@nara-ac.local'
  AND (username IS NULL OR trim(username) = '');

-- Backfill remaining existing accounts from email local-part (append id on collision)
UPDATE users u
SET username = regexp_replace(lower(split_part(u.email, '@', 1)), '[^a-z0-9._-]', '', 'g')
  || CASE
       WHEN EXISTS (
         SELECT 1 FROM users u2
         WHERE u2.id < u.id
           AND regexp_replace(lower(split_part(u2.email, '@', 1)), '[^a-z0-9._-]', '', 'g')
             = regexp_replace(lower(split_part(u.email, '@', 1)), '[^a-z0-9._-]', '', 'g')
       ) THEN u.id::text
       ELSE ''
     END
WHERE u.username IS NULL OR trim(u.username) = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower
  ON users (lower(username))
  WHERE username IS NOT NULL;
