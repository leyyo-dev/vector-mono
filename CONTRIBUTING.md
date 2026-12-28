# Contributing

Leyyo monorepo of vector databases (the leyyo `mon` rules). The base package `@leyyo/vector` lives
in `workspaces/base`; every driver is `@leyyo/vector-{role}` in `workspaces/{role}`. The root
`workspaces` field lists them in build order. The design and its decisions are in
`docs/design.md`, the later phases in `docs/todo.md` of leyyo/common-mono; `workspaces.md` lists the packages planned.
The developer tools (version, commit, publish, banner) come from the global leyyo CLI
(`npm i -g @leyyo/cli-runner`); nothing a CI runs needs it.

## Dependencies

- `@leyyo/core` comes from the registry (leyyo/common-mono publishes it). It is a peer dependency
  of every package, and a dev dependency for its own tests.
- `@leyyo/vector` is a peer dependency of every driver, linked with `"*"` as a dev dependency.
- The library of a driver is installed by that driver only. A driver loads it with `await import(...)`
  when the store opens (types with `import type`, a small cached loader in `src/{driver}-library.ts`),
  so importing the driver loads no library; it is re-exported only from the driver's `/sdk` entry
  (`qdrant`, `chroma`, `weaviate`, `pinecone`, `milvus`, `lancedb` with `arrow`, `faiss`,
  `sqliteVec`, `s3vectors`: `import { qdrant } from '@leyyo/vector-qdrant/sdk'`), never from its
  main entry.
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

- Vector databases are data sources (the leyyo `dsr` rule), not providers (`prv.6.1`): a driver
  `Vector{Driver}` extends `VectorBase`, its setup `VectorSetup` (`.configure(...)`,
  `.native(...)`, `.attach()`); its config `Vector{Driver}Config` (`VECTOR_{DRIVER}_*`) is on
  demand. `.attach()` adds the store to the pool (`vectors.get(name)`, `main` by default,
  `@InjectVector`), and `VectorHost` registers them with `connections` of `@leyyo/core` and closes
  them at shutdown. Vector stores are `outbound` (`static direction` of `VectorBase`): a store
  opens on its first call (`connection.ensureOpen()` in the base), or at bootstrap when it is
  eager (`eager` of its options, `VECTOR_{DRIVER}_EAGER`, `VECTOR_EAGER` of `VectorConfig`, which
  wins); `VectorMemory` is eager by default (`static defaultEager`). Its config is read at start
  either way.
- The fields of a config that name, reach or authenticate the store, or say where it keeps its
  data (host, port, url, address, bucket, region, endpoint, tenant, database, user, password, keys,
  token, TLS, schema, folder, key prefix) are `@Sealed()` (`dsr.9.1`); the tuning ones (timeouts,
  waits) are not. Each driver's config test checks which.
- The drivers on another Leyyo package (`postgres`, `sqlite`, `mongo`, `couchbase`, `redis`) build
  on its driver (`dsr.5`): their configs extend the root's under their own prefix with a
  `fallback`, and `VectorBase.shareOf` finds an attached root connection with the same parameters
  to share. A driver lists the metrics its store has in `metrics` (sqlite-vec and S3 Vectors have
  no `dot`).
- The base checks every argument before a driver sees it; a driver implements the protected
  methods (`makeCollection`, `upsertRecords`, `searchRecords`, ...) and maps the errors of its
  library to the error classes of `@leyyo/vector` in `errorClassOf`.
- Every driver gives the distance in the form of `VectorMetric` (lower is closer): `cosine` is
  `1 - cosine similarity`, `euclidean` the L2 distance, `dot` the negative dot product.
- A driver whose store cannot filter sets `hasFilter` to `false` (Faiss); the base refuses
  filters.
- `VectorHost` registers a non-critical health check per store (`vector-<name>`, running
  `ping()`) with `healthChecks` of `@leyyo/core`; `@leyyo/app-infra` plugs into it when the
  application imports it, and the package never depends on it or loads it. `vectorMetrics` creates
  its metrics through `metricFactory` of `@leyyo/core` at their first use (`vector_operations_total{connection, op, result}`,
  `vector_operation_duration_seconds{connection, op}`), measured in the base for every driver;
  labels never hold a collection, an id, a vector or a filter (`inf.4.3`). `vectorMetrics` is the
  Prometheus instance; `metrics` of a store stays the list of its distance metrics.
- Hooks (`docs/hooks.md` of leyyo/common-mono): `vectors.hook(...)` attaches a `VectorHook`
  (`SourceHook` of `@leyyo/core`) or a transport to `vectorHooks` (`src/hooks.ts`, not exported).
  `VectorBase.connect()` calls `sourceHookTool.opened(...)` after a successful open and `close()`
  calls `sourceHookTool.closed(...)`, so every driver and the memory implementation report;
  `vectors.$testReset()` forgets the hooks too. A connection's own hooks (`.hook(...)` of
  `VectorSetup`, a `HookSet` per setup) travel like the library of `.native(...)`: the factory's
  last argument, every driver's constructor, then `VectorBase`, which passes them as `own` to
  `sourceHookTool`. A new driver passes `hooks` through. Tests that use `sourceHooks` call its
  `$testReset()` in their cleanup.
  A driver built on another repo's driver passes the root's area to `shareOf(own, attached, area)`
  (`sql` for postgres, `document` for couchbase and mongo, `cache` for redis; sqlite opens a connection of its own and shares none); the shared connection goes out as `sharedWith`.
- Every package registers itself with `packageGuard` in `src/leyyo/guard.ts`, the first import of its
  `index.ts`.
- Error and literal texts live in `src/assets/i18n/en.json` (the leyyo `txt` rule); a test checks
  them.

## Tests

- Vitest; tests live in each package's `test/` folder as `*.test.ts`, named by their id
  (`[vector-t12] ...`, numbers from `commands/next-id.cjs` of leyyo/common-mono).
- `describe`/`test` are imported from `vitest` (never `it`); assertions use `node:assert`
  (`import { strict as assert } from 'node:assert'`), and `testMatch` of `@leyyo/core/testing`
  where it has no form (`same`, `like`, `error`, `anyOf`, `text`, `someOf`). Never Vitest's
  `expect`; ESLint asks for `test` and for an assertion in every test.
- Test runs are quiet: console output shows only for failing tests.
- The shared test helpers come from the registry: `guardSuite` of `@leyyo/test/vitest` is every
  package's `guard.test.ts`; `dataSourceContractSuite` tests the contract of the area (pool, setup,
  host, attach guard, optional connections, closed and dropped connections, health checks, hooks, metrics) through the fake store of the base
  (`contract.test.ts`); `testTool` of `@leyyo/core/testing` gives the config sources, the error
  and rejection readers, `flush`, the recording transport and the server keys (`envOf`);
  `testKit.tempFolder` / `vitestKit.tempFolder` of `@leyyo/test` the folders of the file stores.
- The memory implementation of the base (`prv.6.8`) is `VectorMemory`; the shared suite of
  `@leyyo/vector-testing` (`vectorSuite`) runs against it, and every driver runs it too. The
  in-process drivers (LanceDB, Faiss, SQLite) run it always; the others when their own keys are
  set (`dsr.7.1`). The values are in the "Env" blocks of the leyyo catalog (`test-containers/README.md` of
  leyyo/docker-compose; Couchbase over `couchbase://127.0.0.1:41210?network=external`):
  | Keys                                                          | Local container       |
  | ------------------------------------------------------------- | --------------------- |
  | `VECTOR_QDRANT_URL`                                           | `ly-qdrant`           |
  | `VECTOR_CHROMA_HOST`, `_PORT`                                 | `ly-chroma`           |
  | `VECTOR_POSTGRES_*` (or `SQL_POSTGRES_*`), with pgvector      | `ly-pgvector`         |
  | `VECTOR_WEAVIATE_HTTP_HOST`, `_HTTP_PORT`, `_GRPC_PORT`       | `ly-weaviate`         |
  | `VECTOR_REDIS_URL` (Redis 8)                                  | `ly-redis`            |
  | `VECTOR_MONGO_URL`, `_DATABASE` (Atlas Vector Search)         | `ly-mongo-atlas`      |
  | `VECTOR_MILVUS_ADDRESS`                                       | `ly-milvus`           |
  | `VECTOR_COUCHBASE_*` (or `DOCUMENT_COUCHBASE_*`), Couchbase 8 | `ly-couchbase`        |
  | `VECTOR_PINECONE_API_KEY`                                     | none: Pinecone itself |
  | `VECTOR_AWS_BUCKET`, with AWS credentials and region          | none: S3 Vectors      |
- A run against the real servers is recorded in `docs/real-runs.json`: every suite gated on a
  server's keys says what it runs against (`vitestKit.useRealRun(...)` of `@leyyo/test/vitest`,
  first in its `describe`). Record with a full run, the server keys set and `LEYYO_REAL_RUNS=1`
  (`LEYYO_REAL_RUNS=1 npm test`), never with a filter (`-t`, one file): the line counts the tests
  that ran. Without the switch nothing is written.

## Before committing

`npm run check` must pass. Packages version on their own: every commit raises the version of each package it changes and leaves the others as they are. Stage the files (`git add`), then `leyyo commit "<message>"` raises the build number of the changed packages when needed (`leyyo bump minor -w <workspace>` and the like for a bigger step). The pre-commit hook (`leyyo guard`) refuses a commit that leaves a changed package at its version in `HEAD` or moves the version of a package that did not change.
