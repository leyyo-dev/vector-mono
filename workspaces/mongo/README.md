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

░█████████████  ░███████ ░████████  ░████████ ░███████
░██   ░██   ░██░██    ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██   ░███░██    ░██
░██   ░██   ░██ ░███████ ░██    ░██ ░█████░██ ░███████
                                          ░██
                                    ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 mongodb
🟩 atlas
🟩 experimental
🟩 node-only

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

Runtime: Node.js only (@leyyo/document-mongodb).

# @leyyo/vector-mongo

The MongoDB driver of `@leyyo/vector`, on its vector search (Atlas, or MongoDB 8.2+ with `mongot`),
on a store of `@leyyo/document-mongodb`.

```ts
import { VECTOR_MONGO_CONFIG, VectorMongo } from '@leyyo/vector-mongo';

// VECTOR_MONGO_*, or DOCUMENT_MONGODB_* (except the URL and the password)
const docs = VectorMongo.create().configure(VECTOR_MONGO_CONFIG).attach();

// or the options in code, with the MongoDB client's options
VectorMongo.create('docs')
  .configure({ url, database: 'app', indexWaitMs: 120_000 })
  .native({ maxPoolSize: 20 })
  .attach();
```

A record is the document `{ _id, embedding, metadata }`; the collection has the search index
`vector`, with the declared fields as filters, and creating it waits until it is queryable
(`indexWaitMs`, 60 s by default). Search indexes catch up in the background.

Only a collection with that index (a vector on `embedding`) is a vector collection, so a collection
of the application in the same database is safe: `hasCollection` is false, `dropCollection` does
nothing, and `createCollection` on its name fails with `VectorQueryError` (`reason:
'not-a-collection'`; vector-t270). An empty collection without the index is what a create that broke
off leaves; `createCollection` gives it its index (vector-t271). **Behaviour change (2026-12-24):**
before, any collection of the name counted and could be dropped.

`VECTOR_MONGO_*`
(`VectorMongoConfig`) is the config of `@leyyo/document-mongodb` under its own prefix: a key that is
not set falls back to `DOCUMENT_MONGODB_*`, except its secrets (`VECTOR_MONGO_URL` is set on its
own). When it opens, the store shares an attached `DocumentMongodb` with the same parameters (and no
`.native(...)`; `indexWaitMs` and `timeoutMs` don't count), opening it when it has not opened yet
(a document store opens on its first call unless it is eager), or opens one of its own with the options
of `.native(...)`, which it closes with itself; a shared one stays its own host's.

A store opens on its first call (an upsert, a query, a ping); `eager` (`VECTOR_MONGO_EAGER`, or
`VECTOR_EAGER` for every store, which wins) opens it at bootstrap; like the other keys,
`VECTOR_MONGO_EAGER` falls back to `DOCUMENT_MONGODB_EAGER` when it is not set (its own key wins). Its config is read and checked at bootstrap either
way, and `.native` exists once it is open (after its first call or `await store.connect()`).

<!-- lists:start -->

## Markers

The collection `leyyo_vector_markers` keeps the markers (`getMarker`, `setMarkerIf`): small keyed
texts for leases and locks across processes, not vector records; a marker is `{ _id: key, value }`,
read by its `_id`, never through a search index (vector-t246). A create is `insertOne` (the unique `_id` lets one
taker in), a change or a removal `updateOne` / `deleteOne` filtered on `_id` and the value expected;
each is atomic on its document.

## Environment variables

| Key                                        | Type                 | Default                                                         | Secret | Aliases |
| ------------------------------------------ | -------------------- | --------------------------------------------------------------- | ------ | ------- |
| `VECTOR_MONGO_URL`                         | text                 | (required)                                                      | secret |         |
| `VECTOR_MONGO_DATABASE`                    | text                 | (required), else `DOCUMENT_MONGODB_DATABASE`                    |        |         |
| `VECTOR_MONGO_USERNAME`                    | text \| undefined    | (optional), else `DOCUMENT_MONGODB_USERNAME`                    |        |         |
| `VECTOR_MONGO_PASSWORD`                    | text \| undefined    | (optional)                                                      | secret |         |
| `VECTOR_MONGO_SCAN_LIMIT`                  | integer \| undefined | (optional), else `DOCUMENT_MONGODB_SCAN_LIMIT`                  |        |         |
| `VECTOR_MONGO_SOCKET_TIMEOUT_MS`           | integer \| undefined | (optional), else `DOCUMENT_MONGODB_SOCKET_TIMEOUT_MS`           |        |         |
| `VECTOR_MONGO_ACQUIRE_TIMEOUT_MS`          | integer \| undefined | (optional), else `DOCUMENT_MONGODB_ACQUIRE_TIMEOUT_MS`          |        |         |
| `VECTOR_MONGO_QUERY_TIMEOUT_MS`            | integer \| undefined | (optional), else `DOCUMENT_MONGODB_QUERY_TIMEOUT_MS`            |        |         |
| `VECTOR_MONGO_WRITE_TIMEOUT_MS`            | integer              | `30000`, else `DOCUMENT_MONGODB_WRITE_TIMEOUT_MS`               |        |         |
| `VECTOR_MONGO_CONNECT_TIMEOUT_MS`          | integer \| undefined | (optional), else `DOCUMENT_MONGODB_CONNECT_TIMEOUT_MS`          |        |         |
| `VECTOR_MONGO_SERVER_SELECTION_TIMEOUT_MS` | integer \| undefined | (optional), else `DOCUMENT_MONGODB_SERVER_SELECTION_TIMEOUT_MS` |        |         |
| `VECTOR_MONGO_INSECURE_REASON`             | text \| undefined    | (optional), else `DOCUMENT_MONGODB_INSECURE_REASON`             |        |         |
| `VECTOR_MONGO_INDEX_WAIT_MS`               | integer \| undefined | (optional), else `DOCUMENT_MONGODB_INDEX_WAIT_MS`               |        |         |
| `VECTOR_MONGO_TIMEOUT_MS`                  | integer \| undefined | (optional), else `DOCUMENT_MONGODB_TIMEOUT_MS`                  |        |         |
| `VECTOR_MONGO_EAGER`                       | boolean \| undefined | (optional), else `DOCUMENT_MONGODB_EAGER`                       |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
