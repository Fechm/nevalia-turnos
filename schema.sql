-- Esquema de la base de datos (Cloudflare D1 / SQLite)
-- Varios equipos: cada equipo tiene sus integrantes, sus parámetros y sus pagos, separados del resto.

CREATE TABLE IF NOT EXISTS teams (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id         INTEGER NOT NULL REFERENCES teams(id),
  username        TEXT NOT NULL UNIQUE COLLATE NOCASE,  -- único en toda la app: se ingresa sólo con usuario
  name            TEXT NOT NULL,
  pass_hash       TEXT NOT NULL,
  salt            TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'worker' CHECK (role IN ('admin','worker')),
  in_rotation     INTEGER NOT NULL DEFAULT 1,   -- participa del calendario de turnos
  orden           INTEGER NOT NULL DEFAULT 0,   -- posición en la rotación
  active          INTEGER NOT NULL DEFAULT 1,
  start_date      TEXT,                         -- fecha de ingreso (YYYY-MM-DD)
  rate_day        INTEGER NOT NULL DEFAULT 0,   -- valor bruto turno día (CLP)
  rate_night      INTEGER NOT NULL DEFAULT 0,   -- valor bruto turno noche (CLP)
  pay_type        TEXT NOT NULL DEFAULT 'honorarios' CHECK (pay_type IN ('honorarios','contrato')),
  afp_name        TEXT NOT NULL DEFAULT 'Modelo',
  afp_pct         REAL NOT NULL DEFAULT 10.58,  -- 10% + comisión AFP
  health_pct      REAL NOT NULL DEFAULT 7,      -- Fonasa 7% o plan Isapre
  contract_kind   TEXT NOT NULL DEFAULT 'indefinido' CHECK (contract_kind IN ('indefinido','plazo_fijo')),
  pay_basis       TEXT NOT NULL DEFAULT 'turno', -- turno · hora · mensual (los dos últimos, en horario semanal)
  rate_hour       INTEGER NOT NULL DEFAULT 0,   -- valor bruto por hora (CLP)
  salary          INTEGER NOT NULL DEFAULT 0,   -- sueldo bruto mensual (CLP)
  week_hours      TEXT NOT NULL DEFAULT '',     -- horario propio (JSON de 7 tramos); vacío = el del equipo
  must_change_pw  INTEGER NOT NULL DEFAULT 0,
  tour_seen       INTEGER NOT NULL DEFAULT 0,   -- ya vio el tutorial (se muestra solo una vez por persona)
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  team_id  INTEGER NOT NULL,
  key      TEXT NOT NULL,
  value    TEXT NOT NULL,
  PRIMARY KEY (team_id, key)
);

CREATE TABLE IF NOT EXISTS payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pay_date    TEXT NOT NULL,          -- YYYY-MM-DD
  amount      INTEGER NOT NULL,       -- CLP líquido pagado
  note        TEXT NOT NULL DEFAULT '',
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Cambios puntuales de turno (reemplazos, permisos, cambios entre compañeros)
CREATE TABLE IF NOT EXISTS overrides (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day      TEXT NOT NULL,             -- YYYY-MM-DD
  shift    TEXT NOT NULL CHECK (shift IN ('D','N','L','T')),  -- T = trabaja (horario semanal)
  hours    REAL,                      -- horas de ese día, si difieren del horario
  unpaid   INTEGER NOT NULL DEFAULT 0, -- libre sin goce de sueldo (se descuenta del sueldo mensual)
  note     TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, day)
);

CREATE INDEX IF NOT EXISTS idx_users_team ON users(team_id, orden);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, pay_date);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
