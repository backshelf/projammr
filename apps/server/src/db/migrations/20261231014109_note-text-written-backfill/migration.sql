-- Custom SQL migration file, put your code below! --

-- The last save is the best that is known of when a note's text was written.
-- Only its author can write one that is on no track, so that much is known of
-- by whom; a linked one could have been written by anyone in the project.
UPDATE notes SET
  body_written_at = updated_at,
  body_written_by = CASE WHEN track_id IS NULL THEN author_id END;
