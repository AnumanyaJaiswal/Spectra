BEGIN;
ALTER TABLE repository_analyses
  ADD COLUMN last_accessed_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN pinned boolean NOT NULL DEFAULT false;
CREATE INDEX repository_analyses_last_accessed_at_idx ON repository_analyses(last_accessed_at);
CREATE TABLE blob_cache (
  sha text PRIMARY KEY,
  content text NOT NULL,
  last_accessed_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX blob_cache_last_accessed_at_idx ON blob_cache(last_accessed_at);
LOCK TABLE repository_files IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT sha FROM repository_files WHERE content IS NOT NULL
             GROUP BY sha HAVING min(content) <> max(content)) THEN
    RAISE EXCEPTION 'Conflicting cached content for one SHA';
  END IF;
END $$;
INSERT INTO blob_cache (sha,content)
  SELECT DISTINCT ON (sha) sha,content FROM repository_files WHERE content IS NOT NULL ORDER BY sha;
ALTER TABLE repository_files DROP COLUMN content;
ALTER TABLE conversations DROP CONSTRAINT conversations_analysis_id_fkey,
  ADD CONSTRAINT conversations_analysis_id_fkey FOREIGN KEY (analysis_id)
  REFERENCES repository_analyses(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE explanations DROP CONSTRAINT explanations_analysis_id_fkey,
  ADD CONSTRAINT explanations_analysis_id_fkey FOREIGN KEY (analysis_id)
  REFERENCES repository_analyses(id) ON DELETE RESTRICT ON UPDATE CASCADE;
COMMIT;