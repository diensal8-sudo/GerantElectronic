-- Esegui questa query nel visualizzatore SQL collegato al database Turso.
SELECT
  id,
  full_name AS nome,
  email,
  role AS ruolo,
  CASE email_verified
    WHEN 1 THEN 'Sì'
    ELSE 'No'
  END AS email_confermata,
  datetime(created_at, 'unixepoch') AS registrato_il
FROM users
ORDER BY created_at DESC;
