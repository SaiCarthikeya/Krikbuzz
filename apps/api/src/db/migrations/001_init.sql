CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'innings_break', 'completed')),
  overs_per_innings INT NOT NULL DEFAULT 5,
  cycle_id INT NOT NULL DEFAULT 1,
  current_innings INT NOT NULL DEFAULT 1,
  current_over INT NOT NULL DEFAULT 1,
  last_seq INT NOT NULL DEFAULT 0,
  target INT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS balls (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle_id INT NOT NULL,
  seq INT NOT NULL,
  innings INT NOT NULL CHECK (innings IN (1, 2)),
  over_num INT NOT NULL,
  ball_in_over INT NOT NULL,
  is_legal BOOLEAN NOT NULL DEFAULT TRUE,
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs INT NOT NULL DEFAULT 0,
  extra_runs INT NOT NULL DEFAULT 0,
  extra_type TEXT CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye')),
  is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type TEXT,
  commentary TEXT NOT NULL DEFAULT '',
  score_runs INT NOT NULL,
  score_wickets INT NOT NULL,
  score_overs TEXT NOT NULL,
  score_run_rate NUMERIC(5,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq ASC);
CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings ON balls (match_id, cycle_id, innings);

CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle_id INT NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings INT NOT NULL CHECK (innings IN (1, 2)),
  over_num INT NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points INT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, cycle_id, user_id, innings, over_num)
);

CREATE INDEX IF NOT EXISTS idx_predictions_leaderboard ON predictions (match_id, user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages (match_id, created_at DESC);
