//! Shared verified object-fetching engine for `restore`, `clone`, `fetch` and
//! `pull`.
//!
//! Fetches missing objects from `POST /repos/:id/objects/fetch` in bounded
//! chunks, verifies every zstd frame's kind byte, decompressed size limit and
//! SHA-256 content address before anything is persisted, and walks commit
//! lineages and save trees in minimal layered rounds.

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::Read;

use serde::Serialize;
use thiserror::Error;

use super::hub;
use super::pack::MAX_OBJECT_BYTES;
use super::{Remote, RemoteError};
use crate::repo::{Commit, Save};
use crate::store::{
    ObjectId, ObjectKind, ObjectRead, Store, StoreError, decode_chunked, read_tree_object,
};

/// The most a single fetch answer may take, bounding memory held per request.
const MAX_FETCH_BYTES: usize = 1 << 30;

/// The most hashes one `objects/fetch` request may ask for.
const FETCH_CHUNK: usize = 10_000;

/// The hub's 409 error code when it lacks some requested objects.
const OBJECTS_MISSING_CODE: &str = "objects_missing";

/// Bytes before each frame: 32-byte id, 1-byte kind, 4-byte LE frame length.
const RECORD_HEADER: usize = 32 + 1 + 4;

/// Rows requested per `GET /sessions/:id/commits` page.
const HISTORY_PAGE: usize = 500;

/// Maximum pages walked for one session's commit list, guarding against a
/// malformed server repeating the same cursor.
const MAX_HISTORY_PAGES: usize = 100;

/// An object decoded from a fetch answer: its kind and raw uncompressed body.
pub(super) type Object = (ObjectKind, Vec<u8>);

#[derive(Serialize)]
struct FetchBody<'a> {
    hashes: &'a [ObjectId],
}

/// Failure while fetching or verifying objects from the hub.
#[derive(Debug, Error)]
pub(super) enum FetchError {
    #[error(
        "The hub does not hold all required objects ({} missing).",
        .0.len()
    )]
    Incomplete(Vec<ObjectId>),
    #[error("The hub's answer is not what was asked for: {0}")]
    BadAnswer(String),
    #[error(transparent)]
    Remote(#[from] RemoteError),
    #[error(transparent)]
    Store(#[from] StoreError),
}

struct CombinedRead<'a> {
    fetched: &'a HashMap<ObjectId, Object>,
    store: Option<&'a Store>,
}

impl ObjectRead for CombinedRead<'_> {
    fn get(&self, id: &ObjectId) -> Result<Object, StoreError> {
        if let Some(object) = self.fetched.get(id) {
            return Ok(object.clone());
        }
        match self.store {
            Some(store) => store.get(id),
            None => Err(StoreError::Missing(*id)),
        }
    }
}

/// Fetches and verifies objects into an in-memory map before committing them
/// to a [`Store`] in one durable batch.
pub(super) struct ObjectFetcher<'a> {
    remote: &'a Remote,
    hub_repo: i64,
    store: Option<&'a Store>,
    pub(super) objects: HashMap<ObjectId, Object>,
    pub(super) requests: usize,
    on_progress: &'a mut dyn FnMut(usize),
}

impl<'a> ObjectFetcher<'a> {
    pub(super) fn new(
        remote: &'a Remote,
        hub_repo: i64,
        store: Option<&'a Store>,
        on_progress: &'a mut dyn FnMut(usize),
    ) -> Self {
        Self {
            remote,
            hub_repo,
            store,
            objects: HashMap::new(),
            requests: 0,
            on_progress,
        }
    }

    pub(super) fn contains(&self, id: &ObjectId) -> bool {
        self.objects.contains_key(id) || self.store.is_some_and(|s| s.contains(id))
    }

    fn reader(&self) -> CombinedRead<'_> {
        CombinedRead {
            fetched: &self.objects,
            store: self.store,
        }
    }

    pub(super) fn read_commit(&self, id: &ObjectId) -> Result<Commit, FetchError> {
        self.read_json(id, ObjectKind::Commit)
    }

    pub(super) fn read_save(&self, id: &ObjectId) -> Result<Save, FetchError> {
        self.read_json(id, ObjectKind::Save)
    }

    fn read_json<T: serde::de::DeserializeOwned>(
        &self,
        id: &ObjectId,
        kind: ObjectKind,
    ) -> Result<T, FetchError> {
        let (got, body) = self.reader().get(id)?;
        if got != kind {
            return Err(FetchError::BadAnswer(format!(
                "object {id} is a {got:?}, not a {kind:?}"
            )));
        }
        serde_json::from_slice(&body)
            .map_err(|error| FetchError::BadAnswer(format!("object {id}: {error}")))
    }

    /// Consumes the fetcher, returning all verified objects and releasing its
    /// progress callback borrow.
    pub(super) fn into_objects(self) -> HashMap<ObjectId, Object> {
        self.objects
    }

    /// Writes every fetched object into `store` in a single durable batch.
    pub(super) fn write_to_store(&self, store: &Store) -> Result<(), StoreError> {
        write_objects_to_store(&self.objects, store)
    }
}

/// Writes `objects` into `store` in a single durable batch.
pub(super) fn write_objects_to_store(
    objects: &HashMap<ObjectId, Object>,
    store: &Store,
) -> Result<(), StoreError> {
    if objects.is_empty() {
        return Ok(());
    }
    let mut batch = store.batch();
    for (id, (kind, body)) in objects {
        if batch.put(*kind, body)? != *id {
            return Err(StoreError::Corrupt(*id));
        }
    }
    batch.finish()
}

impl<'a> ObjectFetcher<'a> {
    /// Fetches every id in `ids` not yet known locally or already fetched.
    /// A 409 `objects_missing` fails with [`FetchError::Incomplete`].
    pub(super) fn fetch_required(&mut self, ids: &[ObjectId]) -> Result<(), FetchError> {
        let ask = self.dedup_unknown(ids);
        for hashes in ask.chunks(FETCH_CHUNK) {
            let bytes = match self.remote.post_for_bytes(
                &format!("/repos/{}/objects/fetch", self.hub_repo),
                &FetchBody { hashes },
                MAX_FETCH_BYTES,
            ) {
                Ok(bytes) => bytes,
                Err(RemoteError::Refused {
                    status: 409,
                    code: Some(code),
                    details,
                    ..
                }) if code == OBJECTS_MISSING_CODE => {
                    return Err(FetchError::Incomplete(missing_hashes(details.as_ref())?));
                }
                Err(error) => return Err(error.into()),
            };
            self.requests += 1;
            read_records(&bytes, hashes, &mut self.objects)?;
            (self.on_progress)(self.objects.len());
        }
        Ok(())
    }

    /// Fetches as many of `ids` as the hub holds, tolerating `409 objects_missing`
    /// by retrying once without the missing hashes. Returns the subset of `ids`
    /// now present in memory or in `self.store`.
    pub(super) fn fetch_best_effort(
        &mut self,
        ids: &[ObjectId],
    ) -> Result<HashSet<ObjectId>, FetchError> {
        let ask = self.dedup_unknown(ids);
        for hashes in ask.chunks(FETCH_CHUNK) {
            match self.remote.post_for_bytes(
                &format!("/repos/{}/objects/fetch", self.hub_repo),
                &FetchBody { hashes },
                MAX_FETCH_BYTES,
            ) {
                Ok(bytes) => {
                    self.requests += 1;
                    read_records(&bytes, hashes, &mut self.objects)?;
                    (self.on_progress)(self.objects.len());
                }
                Err(RemoteError::Refused {
                    status: 409,
                    code: Some(code),
                    details,
                    ..
                }) if code == OBJECTS_MISSING_CODE => {
                    let missing: HashSet<ObjectId> =
                        missing_hashes(details.as_ref())?.into_iter().collect();
                    let remaining: Vec<ObjectId> = hashes
                        .iter()
                        .copied()
                        .filter(|id| !missing.contains(id))
                        .collect();
                    if !remaining.is_empty() {
                        self.fetch_required(&remaining)?;
                    }
                }
                Err(error) => return Err(error.into()),
            }
        }
        Ok(ids.iter().copied().filter(|id| self.contains(id)).collect())
    }

    /// Fetches commit chains for all `tip_commits` in `session_id` (learning
    /// ancestors via `GET /sessions/:id/commits`), plus their saves, plus any
    /// `extra_saves` and every object needed to materialise `materialise_saves`.
    pub(super) fn fetch_chains_and_saves(
        &mut self,
        session_id: i64,
        tip_commits: &[ObjectId],
        extra_saves: &[ObjectId],
        materialise_saves: &[ObjectId],
    ) -> Result<(), FetchError> {
        let mut commits: Vec<ObjectId> = tip_commits
            .iter()
            .copied()
            .filter(|id| !self.contains(id))
            .collect();
        let mut saves: Vec<ObjectId> = extra_saves
            .iter()
            .copied()
            .chain(materialise_saves.iter().copied())
            .filter(|id| !self.contains(id))
            .collect();

        if !commits.is_empty() {
            let learned = self.learn_ancestors(session_id, &commits)?;
            for (commit_id, save_id) in learned {
                commits.push(commit_id);
                if let Some(save_id) = save_id {
                    saves.push(save_id);
                }
            }
        }

        // Layer state for saves that need full document/tree/leaf/chunk contents.
        let mut pending_saves: Vec<ObjectId> = materialise_saves.to_vec();
        let mut pending_trees: Vec<ObjectId> = Vec::new();
        let mut pending_docs: Vec<ObjectId> = Vec::new();
        let mut pending_leaves: Vec<ObjectId> = Vec::new();
        let mut pending_chunks: Vec<ObjectId> = Vec::new();
        let mut visited_commits: HashSet<ObjectId> = HashSet::new();

        loop {
            let mut wanted = Vec::new();
            wanted.extend(&commits);
            wanted.extend(&saves);
            wanted.extend(&pending_docs);
            wanted.extend(&pending_leaves);
            wanted.extend(&pending_chunks);
            if !wanted.is_empty() {
                self.fetch_required(&wanted)?;
            }

            // Follow both `parent` and `merge_parent` edges plus any unfetched saves.
            let mut next_commits = Vec::new();
            let mut next_saves = Vec::new();
            for id in &commits {
                if !visited_commits.insert(*id) {
                    continue;
                }
                let commit = self.read_commit(id)?;
                for parent in commit.parent.into_iter().chain(commit.merge_parent) {
                    if !visited_commits.contains(&parent) && !self.contains(&parent) {
                        next_commits.push(parent);
                    }
                }
                if !self.contains(&commit.save) {
                    next_saves.push(commit.save);
                }
            }

            // Advance materialisation layers: saves -> docs (tree+side / raw) -> leaves -> chunks.
            let mut next_docs = Vec::new();
            let mut next_trees = Vec::new();
            let mut next_leaves = Vec::new();
            let mut next_chunks = Vec::new();

            if !pending_saves.is_empty() {
                let ready: Vec<ObjectId> = pending_saves
                    .iter()
                    .copied()
                    .filter(|id| self.contains(id))
                    .collect();
                pending_saves.retain(|id| !self.contains(id));
                for save_id in ready {
                    let save = self.read_save(&save_id)?;
                    match (save.raw, save.document()) {
                        (Some(raw), _) => next_leaves.push(raw),
                        (None, Some((tree, side))) => {
                            next_docs.push(*tree);
                            next_docs.push(*side);
                            next_trees.push(*tree);
                        }
                        (None, None) => {
                            return Err(FetchError::BadAnswer(
                                "a save with neither a document nor a file".to_string(),
                            ));
                        }
                    }
                }
            }

            let reader = self.reader();
            for tree_id in &pending_trees {
                for part in read_tree_object(&reader, tree_id)?.parts {
                    next_leaves.extend(part.leaves.iter().map(|leaf| leaf.object));
                }
            }
            for leaf_id in &pending_leaves {
                let (kind, body) = reader.get(leaf_id)?;
                if kind == ObjectKind::Chunked {
                    next_chunks.extend(decode_chunked(&body)?);
                }
            }

            commits = next_commits;
            saves = next_saves;
            pending_docs = next_docs;
            pending_trees = next_trees;
            pending_leaves = next_leaves;
            pending_chunks = next_chunks;

            if commits.is_empty()
                && saves.is_empty()
                && pending_saves.is_empty()
                && pending_docs.is_empty()
                && pending_trees.is_empty()
                && pending_leaves.is_empty()
                && pending_chunks.is_empty()
            {
                return Ok(());
            }
        }
    }

    /// Best-effort fetch of pushed sample leaves and any Chunked sample chunks.
    /// Returns the set of leaf ids whose full byte content is available.
    pub(super) fn fetch_sample_leaves(
        &mut self,
        sample_leaf_ids: &[ObjectId],
    ) -> Result<HashSet<ObjectId>, FetchError> {
        if sample_leaf_ids.is_empty() {
            return Ok(HashSet::new());
        }
        let fetched_leaves = self.fetch_best_effort(sample_leaf_ids)?;
        let mut chunk_ids = Vec::new();
        let mut chunked_map: HashMap<ObjectId, Vec<ObjectId>> = HashMap::new();
        {
            let reader = self.reader();
            for leaf_id in &fetched_leaves {
                if let Ok((ObjectKind::Chunked, body)) = reader.get(leaf_id) {
                    let chunks = decode_chunked(&body)?;
                    chunk_ids.extend(&chunks);
                    chunked_map.insert(*leaf_id, chunks);
                }
            }
        }
        if !chunk_ids.is_empty() {
            let fetched_chunks = self.fetch_best_effort(&chunk_ids)?;
            Ok(fetched_leaves
                .into_iter()
                .filter(|leaf_id| match chunked_map.get(leaf_id) {
                    Some(chunks) => chunks.iter().all(|c| fetched_chunks.contains(c)),
                    None => true,
                })
                .collect())
        } else {
            Ok(fetched_leaves)
        }
    }

    /// Queries `GET /sessions/:id/commits` (paginating via `before` when full
    /// pages come back) and walks ancestor links (both `parent` and
    /// `merge_parent`) from `tips` back to commits already present locally.
    fn learn_ancestors(
        &self,
        session_id: i64,
        tips: &[ObjectId],
    ) -> Result<Vec<(ObjectId, Option<ObjectId>)>, FetchError> {
        let mut by_hash: HashMap<ObjectId, CommitAncestry> = HashMap::new();
        let mut before: Option<i64> = None;
        for _ in 0..MAX_HISTORY_PAGES {
            let rows = hub::list_session_commits(
                self.remote,
                session_id,
                None,
                before,
                Some(HISTORY_PAGE),
            )?;
            let count = rows.len();
            let last_id = rows.last().map(|row| row.id);
            for row in rows {
                if let Ok(id) = row.hash.parse() {
                    let parent = row.parent_hash.as_deref().and_then(|p| p.parse().ok());
                    let merge_parent = row
                        .merge_parent_hash
                        .as_deref()
                        .and_then(|p| p.parse().ok());
                    let save = row.save_hash.as_deref().and_then(|s| s.parse().ok());
                    by_hash.insert(
                        id,
                        CommitAncestry {
                            parent,
                            merge_parent,
                            save,
                        },
                    );
                }
            }
            if count < HISTORY_PAGE {
                break;
            }
            let Some(next_before) = last_id else {
                break;
            };
            if before == Some(next_before) {
                break;
            }
            before = Some(next_before);
            // Stop paginating once every tip's DAG reaches root or stored commits.
            if all_tips_resolved(tips, &by_hash, self.store) {
                break;
            }
        }

        // Iterative 3-color DFS over the DAG so merge diamonds are visited once
        // without false-positive cycle errors while true cycles are rejected.
        let mut out = Vec::new();
        let mut emitted = HashSet::new();
        let mut in_stack = HashSet::new();
        let mut done = HashSet::new();
        let mut stack: Vec<(ObjectId, bool)> = Vec::new();
        for &tip in tips {
            if done.contains(&tip) || self.store.is_some_and(|s| s.contains(&tip)) {
                continue;
            }
            stack.push((tip, false));
            while let Some((node, exiting)) = stack.pop() {
                if exiting {
                    in_stack.remove(&node);
                    done.insert(node);
                    continue;
                }
                if done.contains(&node) {
                    continue;
                }
                if !in_stack.insert(node) {
                    return Err(FetchError::BadAnswer(
                        "commit history contains a cycle".to_string(),
                    ));
                }
                stack.push((node, true));
                let Some(info) = by_hash.get(&node) else {
                    continue;
                };
                if emitted.insert(node) {
                    out.push((node, info.save));
                }
                for parent in info.parent.into_iter().chain(info.merge_parent) {
                    if in_stack.contains(&parent) {
                        return Err(FetchError::BadAnswer(
                            "commit history contains a cycle".to_string(),
                        ));
                    }
                    if done.contains(&parent) || self.store.is_some_and(|s| s.contains(&parent)) {
                        continue;
                    }
                    if by_hash.contains_key(&parent) {
                        stack.push((parent, false));
                    } else {
                        if emitted.insert(parent) {
                            out.push((parent, None));
                        }
                        done.insert(parent);
                    }
                }
            }
        }
        Ok(out)
    }

    fn dedup_unknown(&self, ids: &[ObjectId]) -> Vec<ObjectId> {
        let mut seen = HashSet::new();
        ids.iter()
            .filter(|id| !self.contains(id) && seen.insert(**id))
            .copied()
            .collect()
    }
}

#[derive(Debug, Clone, Copy)]
struct CommitAncestry {
    parent: Option<ObjectId>,
    merge_parent: Option<ObjectId>,
    save: Option<ObjectId>,
}

fn all_tips_resolved(
    tips: &[ObjectId],
    by_hash: &HashMap<ObjectId, CommitAncestry>,
    store: Option<&Store>,
) -> bool {
    let mut visited = HashSet::new();
    let mut queue: VecDeque<ObjectId> = tips.iter().copied().collect();
    while let Some(at) = queue.pop_front() {
        if !visited.insert(at) {
            continue;
        }
        if store.is_some_and(|s| s.contains(&at)) {
            continue;
        }
        match by_hash.get(&at) {
            Some(info) => {
                for parent in info.parent.into_iter().chain(info.merge_parent) {
                    if !visited.contains(&parent) {
                        queue.push_back(parent);
                    }
                }
            }
            None => return false,
        }
    }
    true
}

/// The hashes named in a `409 objects_missing` error's `details.hashes`.
pub(super) fn missing_hashes(
    details: Option<&serde_json::Value>,
) -> Result<Vec<ObjectId>, FetchError> {
    let bad = |what: &str| FetchError::BadAnswer(what.to_string());
    let hashes = details
        .and_then(|details| details.get("hashes"))
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| bad("a refusal that does not list the hashes it is missing"))?;
    if hashes.is_empty() {
        return Err(bad("a refusal that lists no missing hash"));
    }
    hashes
        .iter()
        .map(|hash| {
            hash.as_str()
                .and_then(|hash| hash.parse().ok())
                .ok_or_else(|| FetchError::BadAnswer(format!("`{hash}` is not a hash")))
        })
        .collect()
}

/// Reads and verifies every record in a `POST /repos/:id/objects/fetch` answer.
pub(super) fn read_records(
    bytes: &[u8],
    asked: &[ObjectId],
    objects: &mut HashMap<ObjectId, Object>,
) -> Result<(), FetchError> {
    let bad = |what: &str| FetchError::BadAnswer(what.to_string());
    let mut wanted: HashSet<ObjectId> = asked.iter().copied().collect();
    let mut rest = bytes;
    while !rest.is_empty() {
        let header = rest
            .get(..RECORD_HEADER)
            .ok_or_else(|| bad("an answer that stops inside a record's header"))?;
        let id = ObjectId::from_bytes(header[..32].try_into().expect("32 bytes"));
        let kind_byte = header[32];
        let length = u32::from_le_bytes(header[33..37].try_into().expect("4 bytes")) as usize;
        let end = RECORD_HEADER
            .checked_add(length)
            .ok_or_else(|| bad("an answer with an overflowing record length"))?;
        let frame = rest
            .get(RECORD_HEADER..end)
            .ok_or_else(|| bad("an answer that stops short of a frame"))?;
        rest = &rest[end..];
        if !wanted.remove(&id) {
            return Err(FetchError::BadAnswer(format!(
                "object {id}, which was not asked for or came twice"
            )));
        }
        objects.insert(id, open_frame(&id, kind_byte, frame)?);
    }
    if !wanted.is_empty() {
        return Err(bad(
            "an answer that leaves out objects it did not list as missing",
        ));
    }
    Ok(())
}

/// Verifies a stored zstd frame against `id` and `kind_byte`.
fn open_frame(id: &ObjectId, kind_byte: u8, frame: &[u8]) -> Result<Object, FetchError> {
    let bad = |what: &str| FetchError::BadAnswer(format!("object {id}: {what}"));
    let kind = ObjectKind::from_byte(kind_byte).ok_or_else(|| bad("an unknown kind"))?;
    let decoder = zstd::stream::read::Decoder::new(frame)
        .map_err(|_| bad("a frame that does not decompress"))?;
    let mut content = Vec::new();
    decoder
        .take(MAX_OBJECT_BYTES as u64 + 1)
        .read_to_end(&mut content)
        .map_err(|_| bad("a frame that does not decompress"))?;
    if content.len() > MAX_OBJECT_BYTES {
        return Err(bad("a frame that expands past the object limit"));
    }
    if content.first() != Some(&kind_byte) {
        return Err(bad("a frame whose kind is not the record's"));
    }
    content.drain(..1);
    if ObjectId::of(kind, &content) != *id {
        return Err(FetchError::Store(StoreError::Corrupt(*id)));
    }
    Ok((kind, content))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_records_rejects_u32_max_record_length_without_overflow() {
        let id = ObjectId::of(ObjectKind::Blob, b"x");
        let mut raw = Vec::with_capacity(RECORD_HEADER);
        raw.extend_from_slice(id.as_bytes());
        raw.push(ObjectKind::Blob.as_byte());
        raw.extend_from_slice(&u32::MAX.to_le_bytes());

        let mut objects = HashMap::new();
        let err = read_records(&raw, &[id], &mut objects).unwrap_err();
        assert!(matches!(err, FetchError::BadAnswer(_)), "{err:?}");
    }
}
