-- Custom SQL migration file, put your code below! --

-- Accounts already signed in keep the last-seen time their sessions show.
UPDATE users SET last_seen_at = seen.at
FROM (SELECT user_id, max(updated_at) AS at FROM auth_sessions GROUP BY user_id) AS seen
WHERE seen.user_id = users.id;
