-- A file in the DAW's own application folder is a library sample, as
-- `replaceSessionSamples` stores it (db/queries/session-samples.ts).
UPDATE "session_samples" SET "kind" = 'library'
WHERE "kind" <> 'library'
  AND "path" ~* '[/\\](App-)?Resources[/\\]Builtin[/\\]';
