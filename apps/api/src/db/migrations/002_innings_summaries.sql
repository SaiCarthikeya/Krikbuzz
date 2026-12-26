CREATE TABLE IF NOT EXISTS innings_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle_id INT NOT NULL,
  innings INT NOT NULL CHECK (innings IN (1, 2)),
  summary TEXT NOT NULL,
  highlights JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, cycle_id, innings)
);

CREATE INDEX IF NOT EXISTS idx_innings_summaries_match_cycle
  ON innings_summaries (match_id, cycle_id, innings);
