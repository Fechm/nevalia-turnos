-- Horario semanal (oficina): pago por hora o sueldo mensual, horario propio por persona
-- y cambios de un día con horas distintas. Correr una sola vez:
--   npx wrangler d1 execute nevalia-turnos --remote --file migrations/002_horario_semanal.sql

ALTER TABLE users ADD COLUMN pay_basis TEXT NOT NULL DEFAULT 'turno';
ALTER TABLE users ADD COLUMN rate_hour INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN salary INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN week_hours TEXT NOT NULL DEFAULT '';

-- El turno 'T' (trabaja, horario de oficina) no cabía en la restricción anterior: se rehace la tabla.
CREATE TABLE overrides_new (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day      TEXT NOT NULL,
  shift    TEXT NOT NULL CHECK (shift IN ('D','N','L','T')),
  hours    REAL,
  note     TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, day)
);
INSERT INTO overrides_new (user_id, day, shift, note) SELECT user_id, day, shift, note FROM overrides;
DROP TABLE overrides;
ALTER TABLE overrides_new RENAME TO overrides;
