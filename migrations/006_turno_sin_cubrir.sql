-- Turno que no se hizo y queda sin cubrir a propósito: el resto del calendario no se reacomoda.
-- Correr una sola vez:
--   npx wrangler d1 execute nevalia-turnos --remote --file migrations/006_turno_sin_cubrir.sql

ALTER TABLE overrides ADD COLUMN hold INTEGER NOT NULL DEFAULT 0;
