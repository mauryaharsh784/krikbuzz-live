CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE matches (
  id text PRIMARY KEY,
  title text NOT NULL,
  teams jsonb NOT NULL,
  overs_per_innings int NOT NULL,
  current_cycle int NOT NULL DEFAULT 1,
  last_seq int NOT NULL DEFAULT 0,
  state jsonb NOT NULL,
  last_result text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE game_cycles (
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle int NOT NULL,
  result text,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  PRIMARY KEY (match_id, cycle)
);
CREATE TABLE innings (
  id text NOT NULL,
  match_id text NOT NULL,
  cycle int NOT NULL,
  number int NOT NULL CHECK (number IN (1,2)),
  batting_team text NOT NULL,
  runs int NOT NULL DEFAULT 0,
  wickets int NOT NULL DEFAULT 0,
  legal_balls int NOT NULL DEFAULT 0,
  completed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (match_id, id),
  UNIQUE (match_id, cycle, number),
  FOREIGN KEY (match_id, cycle) REFERENCES game_cycles(match_id, cycle) ON DELETE CASCADE
);
CREATE TABLE balls (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL,
  seq int NOT NULL CHECK (seq > 0),
  cycle int NOT NULL,
  innings int NOT NULL,
  over_no int NOT NULL,
  data jsonb NOT NULL,
  commentary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, seq),
  FOREIGN KEY (match_id, cycle, innings) REFERENCES innings(match_id, cycle, number) ON DELETE CASCADE
);
CREATE INDEX balls_cycle_idx ON balls (match_id, cycle, innings, over_no);
CREATE TABLE predictions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle int NOT NULL,
  innings int NOT NULL CHECK (innings IN (1,2)),
  over_no int NOT NULL CHECK (over_no > 0),
  bucket text NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved','void')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, cycle, innings, over_no)
);
CREATE INDEX predictions_pending_idx ON predictions (match_id, cycle, innings, over_no) WHERE status = 'pending';
CREATE TABLE prediction_results (
  prediction_id bigint PRIMARY KEY REFERENCES predictions(id) ON DELETE CASCADE,
  actual_runs int NOT NULL,
  actual_bucket text NOT NULL,
  points int NOT NULL CHECK (points IN (0,3,10)),
  resolved_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 280),
  moderation text NOT NULL CHECK (moderation IN ('ai','rules_only')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_match_idx ON chat_messages (match_id, id DESC);
CREATE TABLE moderation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL,
  layer text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE match_summaries (
  match_id text NOT NULL,
  cycle int NOT NULL,
  innings int NOT NULL,
  highlights jsonb NOT NULL CHECK (jsonb_array_length(highlights) = 3),
  source text NOT NULL DEFAULT 'computed' CHECK (source IN ('ai','computed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, cycle, innings),
  FOREIGN KEY (match_id, cycle, innings) REFERENCES innings(match_id, cycle, number) ON DELETE CASCADE
);
CREATE TABLE commentary_jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('commentary','summary')),
  key text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
  attempts int NOT NULL DEFAULT 0,
  run_after timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, key)
);
CREATE INDEX jobs_claim_idx ON commentary_jobs (run_after) WHERE status IN ('pending','running');
CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
