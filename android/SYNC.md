# Sync-ready data model (Phase 2 preparation)

Phase 1 (current Android and web builds) is **local-only**:

- Each device has its own SQLite database.
- Moving data between devices is done with the existing JSON backup export/import.
- There are no accounts, no cloud service, no background sync and no real-time sync.

The database already contains scaffolding so that Phase 2 can add phone ↔ PC sync
without rewriting the existing tables.

## Reserved tables

### `sync_meta`

| key | value |
|---|---|
| `device_id` | UUID generated on first run; stable across backups/restores |
| `schema_version` | currently `1` |
| `sync_mode` | currently `local`; Phase 2 may use `paired` / `cloud` |
| `last_sync_at` | empty in Phase 1; set by the sync layer later |

`device_id` is preserved when a backup is imported, so devices remain distinguishable.
`last_sync_at` is cleared on import because local data was replaced.

### `sync_links`

| column | meaning |
|---|---|
| `entity` | logical entity: `bank`, `question`, `attempt`, `note`, `favorite`, `checkin`, `exam_history`, `session`, … |
| `local_id` | local identifier/key, stored as text |
| `remote_id` | server-assigned identifier, filled on first sync |
| `remote_version` | server version/etag for optimistic concurrency |
| `updated_at` | when this mapping was last touched |
| `deleted` | reserved tombstone flag for future delete propagation |

`sync_links` is cleared on backup import; it is rebuilt by the first sync.

## Stable keys already available

| Data | Local key | Sync approach |
|---|---|---|
| Question | `(bank, qhash)` — content hash; notes/favorites use `note_key` | dedupe by content hash; map local integer IDs via `sync_links` |
| Note | `note_key` (content hash of question) | natural key; merge by `updated_at` |
| Favorite | `note_key` | natural key; union + tombstones |
| Check-in | `day` (YYYY-MM-DD, 04:00 learning-day boundary) | natural key |
| Check-in makeup | `month` | natural key |
| Exam history | `session_id` (UUID) | natural key |
| Session | `id` (UUID) | natural key |
| Settings | `key` | natural key; user preference conflict policy to be defined |
| Bank | local integer ID | mapped by `sync_links`; future `sync_uid` can be added without touching backups |
| Attempt / wrong | local integer IDs | append/merge via `sync_links`; attempts are append-only, wrong is derived |
| AI conversations | browser localStorage (`cpa_ai_threads_v1`) | Phase 2 can move to a synced table or keep device-local |

## Phase 2 options (not implemented)

1. **PC / DSH as sync server** — reuse the existing FastAPI service; add `/api/sync/*` endpoints, pairing code or account; phone talks to PC over LAN or a secure tunnel. No third-party cloud required.
2. **Cloud sync server** — deploy the same sync API; accounts required; data encrypted in transit; at-rest policy to be decided.

Whichever server is chosen, the sync client should:

1. Ensure `device_id` and `schema_version` are present.
2. Pull server changes since `last_sync_at` and apply by natural key / `sync_links`.
3. Push local changes, resolving conflicts explicitly (last-write-wins for user notes/settings, append-only for attempts/history/check-ins, tombstones for deletes).
4. Update `last_sync_at` only after a clean transaction.

## Current API

`GET /api/sync/status` returns read-only readiness information:

```json
{
  "mode": "local",
  "protocol_version": 1,
  "device_id": "…",
  "schema_version": "1",
  "last_sync_at": "",
  "counts": {"banks": 0, "questions": 0, "attempts": 0},
  "sync_links": 0
}
```

No write endpoint exists in Phase 1. The endpoint is safe to expose on a local network
because it contains no question text or personal data beyond the random device UUID.
