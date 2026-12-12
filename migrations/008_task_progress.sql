-- Additive. Existing journal rows use version "0" until their first change.
ALTER TABLE journal
  ADD COLUMN revision UUID,
  ADD COLUMN research_run_id TEXT REFERENCES research_runs (id) ON DELETE SET NULL;

CREATE FUNCTION bump_journal_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision := gen_random_uuid();
  RETURN NEW;
END
$$;
CREATE TRIGGER journal_revision BEFORE INSERT OR UPDATE ON journal
  FOR EACH ROW EXECUTE FUNCTION bump_journal_revision();

-- Existing case variants remain intact. Writers serialize by user and group them on read.
CREATE INDEX journal_mission_key ON journal (user_id, lower(mission_id));
CREATE TABLE journal_device_imports (
  user_id TEXT PRIMARY KEY
);

-- A second MCP request UUID may have joined a run already in progress. Retain
-- that decision across completion, restarts and a later deliberate repeat.
CREATE TABLE mcp_start_retries (
  request_thread_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES research_runs (thread_id) ON DELETE CASCADE
);
CREATE INDEX mcp_start_retries_thread ON mcp_start_retries (thread_id);
CREATE INDEX research_runs_user_mission
  ON research_runs (user_id, lower(mission_id), created_at DESC, id DESC);

-- Before 008 an account could have multiple unfinished MCP runs for one issue.
-- Keep that history. Only the newest run can be resumed, even after it ends.
CREATE VIEW latest_mcp_runs AS
SELECT DISTINCT ON (user_id, lower(mission_id))
  user_id, lower(mission_id) AS mission_key, id, thread_id, status, created_at, updated_at
FROM research_runs
WHERE thread_id ~ '^mcp_[a-f0-9]{48}$'
ORDER BY user_id, lower(mission_id), created_at DESC, id DESC;

-- Existing saved tasks regain the controls for live MCP work on upgrade.
-- Do not recreate removed entries or change their owner-selected status.
UPDATE journal j SET research_run_id = r.id
FROM latest_mcp_runs r
WHERE r.user_id = j.user_id AND r.mission_key = lower(j.mission_id)
  AND r.status IN ('in_progress', 'waiting');

-- Only issue numbers already indexed in a published snapshot. No per-user
-- browsing trail, titles or bodies. Retiring the snapshot removes its checks.
CREATE TABLE task_availability (
  snapshot_id TEXT NOT NULL REFERENCES discovery_runs (id) ON DELETE CASCADE,
  repo_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  checked_at BIGINT NOT NULL,
  available BOOLEAN NOT NULL,
  PRIMARY KEY (snapshot_id, repo_id, number)
);
