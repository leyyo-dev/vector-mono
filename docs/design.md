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

## A store attached after `VectorHost.connect` ran (2026-12-23, record-39)

- A store attached after `VectorHost.connect` ran (decided by proposal 2026-12-23, by the session
  that works the todo, not by the user yet; record-39 of leyyo/common-mono; the same design as
  `CacheHost` of cache-mono and `SearchHost` of search-mono): the host opens what is attached late,
  instead of the application declaring `before: [VectorHost]` on its hook (which works, and stays
  allowed). Before, such a store was never registered with `connections`, had no health check, was
  never opened when eager, and its first call failed as unavailable. The pool tells the host of
  every attach through the pool's own watch, `vectors.$leyyo.watch` (`createAttachWatch` of
  `@leyyo/core` 2.0.269, the floor of `@leyyo/vector` since; the host watches from the moment it
  took its list until its shutdown hook). The host registers it with `connections` in the attach
  itself, so its first call opens it (one shared open) whichever hook uses it first, and gives it
  its health check, `vector-<name>`; reading its config and `connections.start` (the open of an
  eager one) run in the background. `VectorHost.connectLate`, a hook of `ready` and of `verify`
  (after every ready hook), waits for them and throws the first failure, so a wrong config or an
  eager required one that cannot open fails the start with its own error, never silently. After
  `verify` nothing waits: the failure is logged as an error (`a vector store attached after the
start failed`) and the call fails with it; the next one tries again. The shutdown hook closes
  everything attached, late ones included, and ends the watch: one attached after it is not opened.
  Not covered: a host that is itself first loaded inside a hook (a plain `import()` with no static
  import of `@leyyo/vector` anywhere) has no bootstrap hook in that start, so nothing watches. Known
  limit, kept on purpose (record-39): a store attached while the application runs gets no decorated
  classes; what the start binds to the stores it finds is not bound again. Tests: vector-t251 …
  vector-t253 (`workspaces/base/test/late-attach.test.ts`, on the fake driver).
- A store attached after a pass of the migrate hosts ran is warned of (decided by proposal
  2026-12-23, by the session that works the todo, not by the user yet; record-39, its first
  sub-item; the key shape of `leyyo.sql.migrate.late.source` of sql-mono).
  `VectorMigrateHost.migrate` and `VectorSeedHost.seed` are one bootstrap pass each, with no late
  pass: a store attached after `migrate` ran gets no migrations in that start, one attached after
  `seed` ran no seeds either. That is still so; what changed is that it is no longer silent:
  `VectorMigrateHost.migrate` (not in a task) observes the pool's watch (`observe` of `AttachWatch`,
  `@leyyo/core` 2.0.270, the floor of `@leyyo/vector-migrate` since: told after `VectorHost` took
  the store, cannot refuse or break the attach), and an attach after a pass logs the developer
  warning `leyyo.vector.migrate.late.source` (`skipped`, `hint`, `fix`), once per name: `skipped`
  names `migrations` when `VECTOR_MIGRATE_ON_START` is on and the migrate pass ran, `seeds` when
  `VECTOR_SEED_ON_START` is on and the seed pass ran. So one attached in a bootstrap hook between
  the two passes is warned of its migrations only: it still gets its seeds, unmigrated. Not a
  warning when nothing is skipped: the check of the history alone (`VECTOR_MIGRATE_SHOULD_CHECK`, on
  by default) would make every application that attaches at runtime warn, for a step that only warns
  itself. The warning opens nothing and counts no pending steps (that needs the history, so an open
  store); the fix it names is `vectorMigrate.migrate(['--<tech>', name])` (and `seed`) after the
  attach, or attaching before the host (`@OnBootstrap({ before: [VectorHost] })`). Unlike sql,
  document and search there is no late pass that runs the steps of one attached inside a later hook;
  that stays open in record-39. `VectorHost`'s `unwatch()` at shutdown ends the observer. No test id
  was reserved for it: it is asserted inside an existing test of
  `workspaces/migrate/test/migrate.test.ts`.
  Changed the next day (below): only one attached while the application runs is still warned of.
- A store attached after `VectorMigrateHost.migrate` ran gets its steps in the same start (decided
  by proposal (2026-12-24); record-39 of leyyo/common-mono). Before, one attached in a later
  bootstrap hook still got its seeds, on a schema that was never migrated. `createStartRuns` of
  `@leyyo/migrate` remembers which stores had their steps, and the hosts only call it:
  `VectorMigrateHost.migrate` runs the first pass, `VectorSeedHost.seed` (end of bootstrap) first
  migrates (or checks) what was attached since, whether the seeds are on or not, and
  `VectorMigrateHost.finish` (`@OnVerify`) does both for what a ready hook attached, before the
  application counts as running. The lock, the history, `VECTOR_MIGRATE_SHOULD_CHECK` and a failing
  step (it stops the start) are those of an early store, since every pass goes through
  `migrateRunner`. Without a late store a later pass reads the list and nothing else. In a task all
  three do nothing: the task runs after the bootstrap stage, over everything attached by then. While
  the application runs nothing runs by itself, since no start is left to fail; the warning
  `leyyo.vector.migrate.late.source` stays for it. The logic is in `@leyyo/migrate` and not here,
  one copy for the areas (vector-t256, vector-t257).
- An optional store that is down at start stops nothing (2026-12-24; `createStartRuns` of
  `@leyyo/migrate` 2.0.32, the floor of the migrate package). Before, its failed run stopped a start
  with `VECTOR_MIGRATE_ON_START`, although `.optional()` promises the opposite. The others get their
  steps; its own run on its return (`Connection.onRestore`), migrations before seeds. The optional
  state is read from `connections` under the area name `vector`, the one `VectorHost` registers with
  (vector-t258, vector-t259).
