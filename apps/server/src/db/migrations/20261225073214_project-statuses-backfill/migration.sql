-- Custom SQL migration file, put your code below! --

-- The three seeded statuses stop being shared: every project gets its own copy
-- of each, which its editors can rename, recolour, reorder and delete, and
-- everything in the project that named the shared one names the copy instead.
-- A project that already has a status of its own by the same name keeps that
-- one and its rows move onto it, since a name is unique within a project. The
-- shared rows stay as the target of the `status_id` column default.
INSERT INTO statuses (project_id, name, percentage, description, colour_hex)
SELECT projects.id, shared.name, shared.percentage, shared.description, shared.colour_hex
FROM projects
CROSS JOIN statuses AS shared
WHERE shared.project_id IS NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TEMPORARY TABLE status_copies AS
SELECT own.project_id, shared.id AS shared_id, own.id AS own_id
FROM statuses AS shared
JOIN statuses AS own ON own.name = shared.name AND own.project_id IS NOT NULL
WHERE shared.project_id IS NULL;
--> statement-breakpoint
-- Lists read by percentage until now, so that is the order each one starts in.
-- On a tie the copy leads, so a project's first status, the one a new track
-- falls to, is still To Do.
UPDATE statuses SET rank = ordered.rank
FROM (
  SELECT statuses.id, row_number() OVER (
    PARTITION BY statuses.project_id
    ORDER BY statuses.percentage, (status_copies.own_id IS NULL), statuses.id
  ) - 1 AS rank
  FROM statuses
  LEFT JOIN status_copies ON status_copies.own_id = statuses.id
) AS ordered
WHERE ordered.id = statuses.id;
--> statement-breakpoint
UPDATE tracks SET status_id = status_copies.own_id
FROM status_copies
WHERE status_copies.project_id = tracks.project_id
  AND status_copies.shared_id = tracks.status_id;
--> statement-breakpoint
UPDATE collections SET status_id = status_copies.own_id
FROM status_copies
WHERE status_copies.project_id = collections.project_id
  AND status_copies.shared_id = collections.status_id;
--> statement-breakpoint
UPDATE project_settings SET value = to_jsonb(status_copies.own_id)
FROM status_copies
WHERE project_settings.key IN ('project-defaults.trackStatusId', 'project-defaults.collectionStatusId')
  AND status_copies.project_id = project_settings.project_id
  AND to_jsonb(status_copies.shared_id) = project_settings.value;
--> statement-breakpoint
-- A saved view keeps its filters as the table's own query string.
UPDATE saved_views SET config = jsonb_set(
  config,
  '{query}',
  to_jsonb(regexp_replace(
    config->>'query',
    '(^|[?&])status=' || status_copies.shared_id || '(?=&|$)',
    '\1status=' || status_copies.own_id
  ))
)
FROM status_copies
WHERE status_copies.project_id = saved_views.project_id
  AND config->>'query' ~ ('(^|[?&])status=' || status_copies.shared_id || '(&|$)');
--> statement-breakpoint
-- The feed records a status change as the two ids and names them from the
-- project's list.
UPDATE activity SET changes = jsonb_set(
  activity.changes,
  '{statusId}',
  jsonb_build_object(
    'from', coalesce(
      (SELECT to_jsonb(own_id) FROM status_copies
       WHERE status_copies.project_id = activity.project_id
         AND to_jsonb(shared_id) = activity.changes->'statusId'->'from'),
      activity.changes->'statusId'->'from'),
    'to', coalesce(
      (SELECT to_jsonb(own_id) FROM status_copies
       WHERE status_copies.project_id = activity.project_id
         AND to_jsonb(shared_id) = activity.changes->'statusId'->'to'),
      activity.changes->'statusId'->'to')
  )
)
WHERE activity.changes ? 'statusId';
--> statement-breakpoint
DROP TABLE status_copies;
