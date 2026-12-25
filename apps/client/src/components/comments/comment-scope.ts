import type { CommentBackend } from "@/components/comments/comment-backend";

const customBackendScopes = new WeakMap<CommentBackend, string>();
let nextCustomScopeId = 1;

/** The namespace a backend's cached threads and drafts are kept under. */
export function scopeKeyForBackend(backend: CommentBackend): string {
  if (backend.scopeKey) return backend.scopeKey;
  let assigned = customBackendScopes.get(backend);
  if (!assigned) {
    assigned = `custom:${nextCustomScopeId++}`;
    customBackendScopes.set(backend, assigned);
  }
  return assigned;
}
