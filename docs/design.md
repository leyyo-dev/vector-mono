# leyyo/vector-mono design

Status: written 2026-11-07; the base, thirteen drivers and the LangChain adapter. The decisions are in
section 9; what is left is in `todo.md`.

## 1. Goal and scope

Named connections to vector databases, set up the same way for every database and handed to the
application through DI. It follows the shape of leyyo/sql-mono and leyyo/columnar-mono and is a
thin layer:

- one setup chain per database, with the same Leyyo options for all of them,
- named stores, opened on their first call (at bootstrap when eager) and closed at shutdown,
- collections (`createCollection`, `dropCollection`, `hasCollection`), records (`upsert`, `get`,
  `delete`, `count`) and similarity queries with filters (`query`), the driver's own client
  (`native`) for everything else,
- one set of error classes, one form of distance, mapped from every driver.

Out of scope, for good or for now:

- **Embeddings.** Vectors come from the application (or from LangChain's embeddings through
  `vector-langchain`).
- **Hybrid and full-text search, sparse vectors, multi-vectors, reranking.** Through `native`.
- **Environment variables.** The application passes the options.

Metrics are in scope since 2026-11-07: `vectorMetrics` (decision 9 below).

## 2. Not providers

Vector databases are remote systems (`prv.6.1`): several of a kind, each owning connections.

| sql-mono      | vector-mono     | Role                                                                                               |
| ------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| `SqlDatabase` | `VectorBase`    | abstract base of a store; drivers extend it                                                        |
| `SqlSetup`    | `VectorSetup`   | the setup chain, ending with `.attach()`                                                           |
| `sqls`        | `vectors`       | the pool of attached stores, by name (`prv.6.4`)                                                   |
| `SqlHost`     | `VectorHost`    | joins the lifecycle: checks the config and opens the eager stores at bootstrap, closes at shutdown |
| `@InjectSql`  | `@InjectVector` | lazy accessor over the pool                                                                        |

## 3. Packages

| Folder                 | Package                   | Library                                              | Runs                 |
| ---------------------- | ------------------------- | ---------------------------------------------------- | -------------------- |
| `workspaces/base`      | `@leyyo/vector`           | none; `VectorMemory` in memory                       | in process           |
| `workspaces/qdrant`    | `@leyyo/vector-qdrant`    | `@qdrant/js-client-rest`                             | server, HTTP         |
| `workspaces/chroma`    | `@leyyo/vector-chroma`    | `chromadb`                                           | server, HTTP         |
| `workspaces/postgres`  | `@leyyo/vector-postgres`  | `pg` through `@leyyo/sql-postgres`, pgvector         | server               |
| `workspaces/weaviate`  | `@leyyo/vector-weaviate`  | `weaviate-client`                                    | server, HTTP + gRPC  |
| `workspaces/redis`     | `@leyyo/vector-redis`     | node-redis through `@leyyo/cache-redis`              | Redis 8, Redis Stack |
| `workspaces/pinecone`  | `@leyyo/vector-pinecone`  | `@pinecone-database/pinecone`                        | cloud                |
| `workspaces/mongo`     | `@leyyo/vector-mongo`     | `mongodb` through `@leyyo/document-mongodb`          | Atlas, mongot        |
| `workspaces/milvus`    | `@leyyo/vector-milvus`    | `@zilliz/milvus2-sdk-node`                           | server, gRPC; Zilliz |
| `workspaces/lance`     | `@leyyo/vector-lance`     | `@lancedb/lancedb`, `apache-arrow`                   | in process, folder   |
| `workspaces/faiss`     | `@leyyo/vector-faiss`     | `faiss-node`                                         | in process           |
| `workspaces/sqlite`    | `@leyyo/vector-sqlite`    | `sqlite-vec` on `node:sqlite` of `@leyyo/sql-sqlite` | in process           |
| `workspaces/couchbase` | `@leyyo/vector-couchbase` | Couchbase SDK through `@leyyo/document-couchbase`    | Couchbase 8          |
| `workspaces/aws`       | `@leyyo/vector-aws`       | `@aws-sdk/client-s3vectors`                          | cloud, S3 Vectors    |
| `workspaces/langchain` | `@leyyo/vector-langchain` | `@langchain/core` (peer)                             | adapter              |

## 4. The API

```ts
VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach(); // VECTOR_QDRANT_*
const docs = VectorQdrant.create('docs').configure({ url, apiKey, timeoutMs: 5_000 }).attach();

await docs.createCollection('articles', {
  dimension: 1536,
  metric: 'cosine', // 'euclidean' | 'dot'
  fields: { lang: 'string', year: 'number', isDraft: 'boolean' },
});
await docs.upsert('articles', [{ id: 'a1', vector, metadata: { lang: 'en', year: 2026 } }]);
const matches = await docs.query('articles', {
  vector,
  limit: 10,
  filter: [{ name: 'lang', op: 'in', values: ['en', 'tr'] }],
});
// [{ id, distance, metadata, vector? }], the closest first
```

- **Names.** Store names are kebab-case; collection names snake_case, 3 to 45 characters, so they
  fit every database (Pinecone takes `-` for `_`, Weaviate a capital first letter).
- **Ids** are texts of 1 to 200 characters. Qdrant and Weaviate take UUIDs: another id becomes a
  UUID v5 of it, and the id is kept in the payload.
- **Metadata** is flat: texts, finite numbers and booleans.
- **Fields.** `fields` declares the metadata fields filters use. Redis, MongoDB and LanceDB index
  them up front and filter on them only; the memory store and Redis refuse a filter on another
  field (`VectorQueryError`), as the strictest stores do.
- **Filters** are a list of conditions joined with AND, with the operators of the leyyo list
  filters: `eq`, `not-eq`, `gt`, `gte`, `lt`, `lte` (numbers), `in`, `not-in`. Records without the
  field match `not-eq` and `not-in` in some stores and not in others.
- **Metrics.** A driver lists the ones it has in `metrics`; another is
  `leyyo.vector.unsupported-metric`.
- **Distance.** Lower is closer, the same for every driver: `cosine` is `1 - cosine similarity`,
  `euclidean` the L2 distance (not its square), `dot` the negative dot product (pgvector's form).
  Drivers convert what their database gives (similarities, squared L2, `1 - dot`, MongoDB's scaled
  scores).
- **Upsert** replaces a known record with its vector and metadata; Chroma merges metadata on its
  own upsert and its client (chromadb 3.5) drops a `null` value, so no call removes one key: the
  driver deletes a known record that loses keys, then writes every record in one upsert.
- **Timeout.** The `timeoutMs` option fails a call with `VectorTimeoutError` after that (opening
  the connection with `VectorUnavailableError`), while the store may still finish it; 5 minutes by
  default (`dsr.10.3`), `0` for no limit. The Redis driver reads the current node-redis client of
  its `CacheRedis` on every call (`clientOf`), since `@leyyo/cache-redis` replaces the client of a
  connection whose command ran out of time.

## 5. Errors

| Class                       | Base                      | When                                                        |
| --------------------------- | ------------------------- | ----------------------------------------------------------- |
| `VectorUnavailableError`    | `ServiceUnavailableError` | not reachable, connection broke, timed out                  |
| `VectorAuthenticationError` | `ServiceUnavailableError` | credentials refused or no right                             |
| `VectorQuotaError`          | `TooManyRequestsError`    | rate limit, quota, size limit                               |
| `VectorTimeoutError`        | `GatewayTimeoutError`     | a call ran past `timeoutMs`                                 |
| `VectorQueryError`          | `BaseError`               | unknown collection, wrong dimension, a filter it cannot run |
| `VectorDatabaseError`       | `BaseError`               | anything else                                               |

Mistakes in the code are `DeveloperError`s with a key: `leyyo.vector.invalid-name`,
`invalid-collection`, `invalid-spec`, `invalid-record`, `invalid-id`, `invalid-query`,
`no-filter`, and the pool's `not-found`, `wrong-class`, `duplicate-name`.

## 6. Lifecycle and health

`VectorHost` attaches a setup left without `.attach()`, reads and checks the config of every store
at bootstrap and registers each with `connections` of `@leyyo/core`; it opens the eager stores
there (`eager`, `VECTOR_{DRIVER}_EAGER`, `VECTOR_EAGER` of `VectorConfig`, which wins; the memory
store by default) and leaves the others for their first call, when the driver loads its library
(`await import(...)`; the library is exported only from the driver's `/sdk` entry). It closes them
at shutdown. Vector stores are `outbound` (`static direction` of `VectorBase`). Every store gets a
non-critical health check `vector-<name>` running `ping()` once it is open, `UP` and idle before
(`healthChecks` of `@leyyo/core`), and `vectorMetrics` measures the operations through
`metricFactory` of `@leyyo/core`; `@leyyo/app-infra` plugs into both when the application imports it
(`vector_operations_total{connection, op, result}`,
`vector_operation_duration_seconds{connection, op}`).

## 7. Memory implementation

`VectorMemory` (`prv.6.8`) keeps collections in the process and searches every record. It is
as strict as the strictest store: a vector of another dimension and a filter on an undeclared
field or with a value of another type are `VectorQueryError`. The shared suite runs on it.

## 8. Tests

`vectorSuite` of `@leyyo/vector-testing`: collections, records, queries with every operator, the
three metrics and their distances, errors and the connection. A target may declare gaps (Faiss:
filters), `settleMs` for stores that index in the background (Pinecone, MongoDB) and
`isNormalizing` (Qdrant keeps cosine vectors at unit length).

| Driver    | Shared suite                                                           |
| --------- | ---------------------------------------------------------------------- |
| memory    | passes, always                                                         |
| lance     | passes, always                                                         |
| faiss     | passes, always (filters are gaps)                                      |
| sqlite    | passes, always (no `dot`)                                              |
| qdrant    | passes on `qdrant/qdrant:v1.15.5`                                      |
| chroma    | passes on `chromadb/chroma:1.3.0`                                      |
| postgres  | passes on `pgvector/pgvector:pg17`                                     |
| weaviate  | passed on Weaviate 1.33; not run since the `dsr` migration (`todo.md`) |
| redis     | passes on `redis:8`                                                    |
| mongo     | passes on `mongodb/mongodb-atlas-local:8.0`                            |
| milvus    | passes on `milvusdb/milvus` (2026-11-08)                               |
| couchbase | passes on Couchbase 8 (2026-11-08)                                     |
| aws       | not run yet (`todo.md`)                                                |
| pinecone  | not run yet (`todo.md`)                                                |

## 9. Decisions

1. Vector databases are not providers; the shape of sql-mono and columnar-mono (2026-11-07). They
   follow the leyyo `dsr` rule since 2026-11-08: `Vector{Driver}`, `.configure(...)`,
   `VECTOR_{DRIVER}_*`.
2. A base of its own, not on `@leyyo/sql` or `@leyyo/document`: collections with a dimension and
   a metric, similarity queries and distances differ from both (2026-11-07).
3. One form of distance, pgvector's, converted by every driver (2026-11-07).
4. Filters with the operators of the leyyo list filters, joined with AND; no OR for now
   (2026-11-07).
5. Stores on a system another Leyyo package connects to reuse that package (`sql-postgres`,
   `document-mongodb`, `cache-redis`) (2026-11-07).
6. LangChain is an adapter over any store (`vector-langchain`), not a driver (2026-11-07).
7. OpenSearch and Elasticsearch stay in leyyo/search-mono; vector-mono holds vector stores and
   databases with a vector index (S3 Vectors, Couchbase, sqlite-vec added 2026-11-07).
8. A driver lists the metrics it has (`metrics`); sqlite-vec and S3 Vectors have no dot product,
   and a collection of a missing metric is a `DeveloperError` (2026-11-07).
9. **Prometheus metrics** (2026-11-07; through the contracts of `@leyyo/core` since 2026-11-16). `vector_operations_total{connection,
op, result}` and `vector_operation_duration_seconds{connection, op}`, measured in the base around
   `connect`, `ping`, `has-collection`, `create-collection`, `drop-collection`, `upsert`, `get`,
   `delete`, `query` and `count`, so every driver has them; `ping` is its own `op`, as in
   columnar-mono. `result` is `ok`, `not-found` (a `get` that found none of its ids) or `error`.
   The labels never hold a collection, an id, a vector or a filter (`inf.4.3`). The instance is
   `vectorMetrics` in `src/metrics.ts`, apart from `metrics` of a store (its distance metrics).
10. **Hooks** (2026-11-08, `docs/hooks.md` of leyyo/common-mono). `vectors.hook(hookOrTransport,
options?)` attaches a `VectorHook` (`= SourceHook`) or a transport; the base tells them `opened`
    after a connection opened and `closed` after it closed (channels `vector.opened`,
    `vector.closed`), with the secrets of the driver's config as digests. A driver that shares a
    root connection (postgres, couchbase, mongo, redis; `dsr.5.5`) names it in `sharedWith`.
11. **Markers and migrations** (2026-11-20). `getMarker` / `setMarkerIf` write a small keyed text
    atomically where the store can (a matched count, a duplicate key, a CAS, one script; the
    memory of the connection for the stores in the process); `hasMarkers` says so. They are not
    called records, which are the vector rows here. `@leyyo/vector-migrate` keeps its history in
    them (and its lease, until the lock moved to `@leyyo/lock` on 2026-12-02). Pinecone, Qdrant, Milvus, Weaviate, Chroma, LanceDB and S3 Vectors have none:
    their migrations run only from a task of a deploy job, as the search area decided, with the
    history a record of `leyyo_migrations`.
