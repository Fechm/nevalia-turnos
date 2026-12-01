-- Pasa una base de un solo equipo a varios equipos.
-- Todo lo existente queda en el equipo 1. Correr una sola vez:
--   npx wrangler d1 execute nevalia-turnos --remote --file migrations/001_varios_equipos.sql

CREATE TABLE IF NOT EXISTS teams (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO teams (id) VALUES (1);

-- SQLite no permite REFERENCES con valor por defecto al agregar columna; la relación la cuida la API.
ALTER TABLE users ADD COLUMN team_id INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_users_team ON users(team_id, orden);

CREATE TABLE settings_new (
  team_id  INTEGER NOT NULL,
  key      TEXT NOT NULL,
  value    TEXT NOT NULL,
  PRIMARY KEY (team_id, key)
);
INSERT INTO settings_new (team_id, key, value) SELECT 1, key, value FROM settings;
DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;
