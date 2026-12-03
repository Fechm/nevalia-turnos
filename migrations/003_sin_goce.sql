-- Permisos sin goce de sueldo (se descuentan del sueldo mensual). Correr una sola vez:
--   npx wrangler d1 execute nevalia-turnos --remote --file migrations/003_sin_goce.sql

ALTER TABLE overrides ADD COLUMN unpaid INTEGER NOT NULL DEFAULT 0;
