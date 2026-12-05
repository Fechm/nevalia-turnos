-- Boletas de honorarios electrónicas emitidas desde Turnos (vía del contribuyente, clave que no se guarda).
ALTER TABLE users ADD COLUMN rut TEXT NOT NULL DEFAULT '';            -- RUT del emisor, para no escribirlo cada vez
ALTER TABLE users ADD COLUMN sii_rechazos INTEGER NOT NULL DEFAULT 0;  -- rechazos seguidos de la clave (el SII la bloquea)

-- A quién se le emite: la clínica, hospital o empresa que paga. Cada persona guarda los suyos.
CREATE TABLE IF NOT EXISTS receptores (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rut        TEXT NOT NULL,                 -- 12345678-9
  nombre     TEXT NOT NULL,
  domicilio  TEXT NOT NULL,
  comuna     INTEGER NOT NULL,              -- código de comuna del SII
  retiene    INTEGER NOT NULL DEFAULT 1,    -- 1 = el receptor retiene; 0 = retiene el propio emisor
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_receptores_user ON receptores(user_id);

CREATE TABLE IF NOT EXISTS boletas (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folio          INTEGER NOT NULL,
  codigo_barras  TEXT NOT NULL,
  fecha_boleta   TEXT NOT NULL,             -- YYYY-MM-DD
  fecha_emision  TEXT,                      -- como la imprime el SII (hora de Chile)
  receptor_rut   TEXT NOT NULL,
  receptor_nombre TEXT NOT NULL,
  glosa          TEXT NOT NULL,
  monto          INTEGER NOT NULL,          -- total honorarios (bruto)
  retencion      INTEGER NOT NULL DEFAULT 0,-- retenido por el receptor (0 si retiene el emisor)
  retiene        TEXT NOT NULL,             -- receptor · emisor
  desde          TEXT,                      -- período que cubre
  hasta          TEXT,
  pdf            BLOB,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_boletas_user ON boletas(user_id, fecha_boleta);
