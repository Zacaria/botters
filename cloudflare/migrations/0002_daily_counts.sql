-- Aggregated daily counters (UTC day): 'visit' = homepage loaded by a browser, 'practice' = PLAY NOW match started without an account.
CREATE TABLE daily_counts (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name));
