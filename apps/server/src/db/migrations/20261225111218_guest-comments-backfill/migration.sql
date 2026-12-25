-- Custom SQL migration file, put your code below! --

-- Comments written through a share link before this were told apart only by
-- their author being an anonymous account, which is lost when a guest registers.
UPDATE comments SET from_guest = true
FROM users
WHERE users.id = comments.user_id AND users.is_anonymous = true;
