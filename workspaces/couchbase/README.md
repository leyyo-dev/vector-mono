<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                ░██
                                ░██
░██    ░██ ░███████  ░███████░████████░███████ ░██░████
░██    ░██░██    ░██░██    ░██  ░██  ░██    ░██░███
 ░██  ░██ ░█████████░██         ░██  ░██    ░██░██
  ░██░██  ░██       ░██    ░██  ░██  ░██    ░██░██
   ░███    ░███████  ░███████    ░████░███████ ░██

                                        ░██       ░██
                                        ░██       ░██
 ░███████  ░███████ ░██    ░██ ░███████ ░████████ ░████████  ░██████  ░███████  ░███████
░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██      ░██░██       ░██    ░██
░██       ░██    ░██░██    ░██░██       ░██    ░██░██    ░██ ░███████ ░███████ ░█████████
░██    ░██░██    ░██░██   ░███░██    ░██░██    ░██░███   ░██░██   ░██       ░██░██
 ░███████  ░███████  ░█████░██ ░███████ ░██    ░██░██░█████  ░█████░██░███████  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 couchbase
🟩 experimental
🟩 node-only

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

Runtime: Node.js only (@leyyo/document-couchbase).

# @leyyo/vector-couchbase

The Couchbase driver of `@leyyo/vector`, for Couchbase 8 (SQL++ `VECTOR_DISTANCE`), on a store of
`@leyyo/document-couchbase`.

```ts
import { VECTOR_COUCHBASE_CONFIG, VectorCouchbase } from '@leyyo/vector-couchbase';

// VECTOR_COUCHBASE_*, or DOCUMENT_COUCHBASE_* (except the password)
const docs = VectorCouchbase.create().configure(VECTOR_COUCHBASE_CONFIG).attach();

// or the options in code, with the SDK's connect options
VectorCouchbase.create('docs')
  .configure({ url, username, password, bucket: 'app' })
  .native({ timeouts: { kvTimeout: 5000 } })
  .attach();
```

A collection is a Couchbase collection of the store's scope with a primary index; a record is the
document `{ embedding, metadata }` under its id, and `leyyo_vector_collections` (made when the store
connects) keeps the dimension and metric of every collection. A collection of the scope without an
entry there is the application's: `createCollection` refuses its name with `VectorQueryError`
(`reason: 'not-a-collection'`), so it is never taken over and dropped later (vector-t272; before
2026-12-24 it was). A create that broke off is finished by the next one. Queries are exact, with
`request_plus` consistency. `VECTOR_COUCHBASE_*` (`VectorCouchbaseConfig`) is the config of
`@leyyo/document-couchbase` under its own prefix: a key that is not set falls back to
`DOCUMENT_COUCHBASE_*`, except the password. When it opens, the store shares an attached
`DocumentCouchbase` with the same parameters (and no `.native(...)`; `timeoutMs` doesn't count),
opening it when it has not opened yet (a document store opens on its first call unless it is
eager), or opens one of its own with the options of `.native(...)`, which it closes with itself; a shared
one stays its own host's.

A store opens on its first call (an upsert, a query, a ping); `eager` (`VECTOR_COUCHBASE_EAGER`, or
`VECTOR_EAGER` for every store, which wins) opens it at bootstrap; like the other keys,
`VECTOR_COUCHBASE_EAGER` falls back to `DOCUMENT_COUCHBASE_EAGER` when it is not set (its own key wins). Its config is read and checked at bootstrap either
way, and `.native` exists once it is open (after its first call or `await store.connect()`).

<!-- lists:start -->

## Markers

The collection `leyyo_vector_markers` of the store's scope keeps the markers (`getMarker`,
`setMarkerIf`): small keyed texts for leases and locks across processes, not vector records; a
marker is the document `{ value }` under its key, read from the data service. It is made at the
first marker call. A create is `insert` (one taker of a key wins), a change or a removal a
`replace` / `remove` with the CAS of the document read, which the server refuses when another write
came in between.

## Environment variables

| Key                                 | Type                 | Default                                                | Secret | Aliases |
| ----------------------------------- | -------------------- | ------------------------------------------------------ | ------ | ------- |
| `VECTOR_COUCHBASE_URL`              | text                 | (required), else `DOCUMENT_COUCHBASE_URL`              |        |         |
| `VECTOR_COUCHBASE_USERNAME`         | text                 | (required), else `DOCUMENT_COUCHBASE_USERNAME`         |        |         |
| `VECTOR_COUCHBASE_PASSWORD`         | text \| undefined    | (optional)                                             | secret |         |
| `VECTOR_COUCHBASE_BUCKET`           | text                 | (required), else `DOCUMENT_COUCHBASE_BUCKET`           |        |         |
| `VECTOR_COUCHBASE_SCOPE`            | text                 | `_default`, else `DOCUMENT_COUCHBASE_SCOPE`            |        |         |
| `VECTOR_COUCHBASE_SCAN_LIMIT`       | integer \| undefined | (optional), else `DOCUMENT_COUCHBASE_SCAN_LIMIT`       |        |         |
| `VECTOR_COUCHBASE_KV_TIMEOUT_MS`    | integer \| undefined | (optional), else `DOCUMENT_COUCHBASE_KV_TIMEOUT_MS`    |        |         |
| `VECTOR_COUCHBASE_QUERY_TIMEOUT_MS` | integer \| undefined | (optional), else `DOCUMENT_COUCHBASE_QUERY_TIMEOUT_MS` |        |         |
| `VECTOR_COUCHBASE_INSECURE_REASON`  | text \| undefined    | (optional), else `DOCUMENT_COUCHBASE_INSECURE_REASON`  |        |         |
| `VECTOR_COUCHBASE_TIMEOUT_MS`       | integer \| undefined | (optional), else `DOCUMENT_COUCHBASE_TIMEOUT_MS`       |        |         |
| `VECTOR_COUCHBASE_EAGER`            | boolean \| undefined | (optional), else `DOCUMENT_COUCHBASE_EAGER`            |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
