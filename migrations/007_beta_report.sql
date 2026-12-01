CREATE TABLE beta_mission_choices (
  id UUID PRIMARY KEY,
  selected_at BIGINT NOT NULL,
  signed_in BOOLEAN NOT NULL
);

CREATE INDEX beta_mission_choices_selected_at ON beta_mission_choices (selected_at);

ALTER TABLE research_runs ADD COLUMN first_published_at BIGINT;

UPDATE research_runs
SET first_published_at = published_at
WHERE published_at IS NOT NULL;

-- Capture the first publication in the same write, including from older app builds.
CREATE FUNCTION remember_first_research_publication()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.first_published_at := NEW.published_at;
  ELSE
    NEW.first_published_at := COALESCE(OLD.first_published_at, NEW.published_at);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER research_runs_first_publication
BEFORE INSERT OR UPDATE OF published_at ON research_runs
FOR EACH ROW EXECUTE FUNCTION remember_first_research_publication();
