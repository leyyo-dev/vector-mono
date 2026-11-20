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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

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
connects) keeps the dimension and metric of every collection. Queries are exact, with
`request_plus` consistency. `VECTOR_COUCHBASE_*` (`VectorCouchbaseConfig`) is the config of
`@leyyo/document-couchbase` under its own prefix: a key that is not set falls back to
`DOCUMENT_COUCHBASE_*`, except the password. At bootstrap the store shares an attached
`DocumentCouchbase` with the same parameters (and no `.native(...)`; `timeoutMs` doesn't count),
or opens one of its own with the options of `.native(...)`, which it closes with itself; a shared
one stays its own host's.

<!-- lists:start -->

## Markers

The collection `leyyo_vector_markers` of the store's scope keeps the markers (`getMarker`,
`setMarkerIf`): small keyed texts for leases and locks across processes, not vector records; a
marker is the document `{ value }` under its key, read from the data service. It is made at the
first marker call. A create is `insert` (one taker of a key wins), a change or a removal a
`replace` / `remove` with the CAS of the document read, which the server refuses when another write
came in between.

## Environment variables

| Key                           | Type                 | Default    | Secret | Aliases |
| ----------------------------- | -------------------- | ---------- | ------ | ------- |
| `VECTOR_COUCHBASE_TIMEOUT_MS` | integer \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
