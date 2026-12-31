
CREATE TABLE IF NOT EXISTS banner_ai_reservations (
 id TEXT PRIMARY KEY,
 day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS banner_ai_day
 ON banner_ai_reservations(day);
