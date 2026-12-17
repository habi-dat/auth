-- better-auth lowercases the email before its case-sensitive lookup on sign-in
-- and password reset, so users stored with capitals cannot log in.
-- Rows whose lowercased email already belongs to another user are left alone
-- (the unique index would reject them); find them with:
--   SELECT id, username, email FROM "User" WHERE email <> lower(trim(email));
UPDATE "User" u
SET email = lower(trim(u.email))
WHERE u.email <> lower(trim(u.email))
  AND NOT EXISTS (
    SELECT 1 FROM "User" o
    WHERE o.id <> u.id AND lower(trim(o.email)) = lower(trim(u.email))
  );

UPDATE "Invite"
SET email = lower(trim(email))
WHERE email <> lower(trim(email));
