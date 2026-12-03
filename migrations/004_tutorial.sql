-- Tutorial: recuerda en la cuenta (no en el navegador) si la persona ya lo vio.
ALTER TABLE users ADD COLUMN tour_seen INTEGER NOT NULL DEFAULT 0;
