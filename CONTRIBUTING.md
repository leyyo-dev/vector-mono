# Contributing

Leyyo monorepo of vector databases (the leyyo `mon` rules). The base package `@leyyo/vector` lives
in `workspaces/base`; every driver is `@leyyo/vector-{role}` in `workspaces/{role}`. The root
`workspaces` field lists them in build order. The design and its decisions are in
`docs/design.md`, the later phases in `docs/todo.md`; `workspaces.md` lists the packages planned.
The developer tools (version, commit, publish, banner) come from the global leyyo CLI
(`npm i -g @leyyo/cli-runner`); nothing a CI runs needs it.

## Dependencies

- `@leyyo/core` comes from the registry (leyyo/common-mono publishes it). It is a peer dependency
  of every package, and a dev dependency for its own tests.
- `@leyyo/vector` is a peer dependency of every driver, linked with `"*"` as a dev dependency.
- The library of a driver is installed by that driver only and re-exported from it (`qdrant`,
  `chroma`, `weaviate`, `pinecone`, `milvus`, `lancedb` with `arrow`, `faiss`, `sqliteVec`,
  `s3vectors`).
- A driver on a system another Leyyo package already connects to builds on that package instead,
  as a peer dependency: `vector-postgres` runs on a database of `@leyyo/sql-postgres`,
  `vector-mongo` on a store of `@leyyo/document-mongodb`, `vector-couchbase` on a store of
  `@leyyo/document-couchbase`, `vector-sqlite` on a database of `@leyyo/sql-sqlite` (with
  `allowExtension: true`), `vector-redis` on the node-redis of
  `@leyyo/cache-redis` (with a connection of its own, to a Redis kept for vectors).
- `@leyyo/vector-langchain` takes `@langchain/core` as a peer dependency (the application's
  LangChain); it never depends on a driver.
- No package reads environment variables; the application passes the options.
- There is no `vector-contracts` and no `vector-types`.
- Inside this repository packages resolve to their source through the `@leyyo/vector-mono`
  condition (tsconfig `customConditions`, Vitest `resolve.conditions`), in builds to `dist/`.

## Code

The code rules of leyyo/common-mono's `CONTRIBUTING.md` apply here as they are: English, JSDoc on
every export, `.ts` extensions in relative imports, `import type`, full strictness, no `any`,
standard TC39 decorators, `@leyyo/core` imported first.

- Vector databases are not providers (`prv.6.1`): a driver extends `VectorStore`, its setup
  `VectorSetup`; `.attach()` adds the store to the pool (`vectors.get(name)`, `@InjectVector`),
  and `VectorHost` opens and closes them with the lifecycle.
- A driver's own setup method (`.qdrant(...)`, `.chroma(...)`) is required; the drivers on
  another Leyyo package (`postgres`, `mongo`) name none and take that package's instance with
  `.database(...)` or `.store(...)` (`prv.6.3`). A driver lists the metrics its store has in
  `metrics` (sqlite-vec and S3 Vectors have no `dot`).
- The base checks every argument before a driver sees it; a driver implements the protected
  methods (`makeCollection`, `upsertRecords`, `searchRecords`, ...) and maps the errors of its
  library to the error classes of `@leyyo/vector` in `errorClassOf`.
- Every driver gives the distance in the form of `VectorMetric` (lower is closer): `cosine` is
  `1 - cosine similarity`, `euclidean` the L2 distance, `dot` the negative dot product.
- A driver whose store cannot filter sets `hasFilter` to `false` (Faiss); the base refuses
  filters.
- When the application has imported `@leyyo/app-infra`, `VectorHost` registers a non-critical
  health check per store (`vector-<name>`, running `ping()`); the package never loads it itself.
  The host also attaches `vectorMetrics` (`vector_operations_total{connection, op, result}`,
  `vector_operation_duration_seconds{connection, op}`), measured in the base for every driver;
  labels never hold a collection, an id, a vector or a filter (`inf.4.3`). `vectorMetrics` is the
  Prometheus instance; `metrics` of a store stays the list of its distance metrics.
- Every package registers itself with `packageGuard` in `src/guard.ts`, the first import of its
  `index.ts`.
- Error and literal texts live in `src/assets/i18n/en.json` (the leyyo `txt` rule); a test checks
  them.

## Tests

- Vitest; tests live in each package's `test/` folder as `*.test.ts`, with hierarchical ids.
- Test runs are quiet: console output shows only for failing tests.
- The memory implementation of the base (`prv.6.8`) is `MemoryVectorStore`; the shared suite of
  `@leyyo/vector/testing` (`vectorSuite`) runs against it, and every driver runs it too. The
  in-process drivers (LanceDB, Faiss, SQLite) run it always; the others when their address is set:
  | Variable               | Value                                                                     |
  | ---------------------- | ------------------------------------------------------------------------- |
  | `QDRANT_URL`           | `http://localhost:6333`                                                   |
  | `CHROMA_URL`           | `http://localhost:8000`                                                   |
  | `PGVECTOR_URL`         | `postgres://user:password@host:5432/database`, with pgvector              |
  | `WEAVIATE_URL`         | `http://localhost:8080`; `WEAVIATE_GRPC_PORT` is 50051 by default         |
  | `REDIS_VECTOR_URL`     | `redis://localhost:6379`, Redis 8 or Redis Stack                          |
  | `PINECONE_API_KEY`     | Pinecone itself; `PINECONE_URL` for another control plane                 |
  | `MONGO_VECTOR_URL`     | `mongodb://host:27017/database?directConnection=true`, with vector search |
  | `MILVUS_ADDRESS`       | `localhost:19530`                                                         |
  | `COUCHBASE_VECTOR_URL` | `couchbase://user:password@host/bucket`, Couchbase 8                      |
  | `S3_VECTORS_BUCKET`    | a vector bucket; AWS credentials and region from the environment          |
- A local run, in throwaway containers: `qdrant/qdrant`, `chromadb/chroma`,
  `pgvector/pgvector:pg17`, `cr.weaviate.io/semitechnologies/weaviate` (with
  `DEFAULT_VECTORIZER_MODULE=none`), `redis:8`, `mongodb/mongodb-atlas-local:8.0` and
  `milvusdb/milvus` (`milvus run standalone` with embedded etcd).

## Before committing

`npm run check` must pass. Every commit raises the version, the same in every workspace:
`leyyo commit "<message>"` raises the build number when needed. The pre-commit hook
(`leyyo guard`) refuses a commit whose version is not greater than the one in `HEAD`.
