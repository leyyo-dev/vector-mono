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

               ░██                            ░██
                                              ░██
░█████████████ ░██ ░████████░██░████░██████░████████░███████
░██   ░██   ░██░██░██    ░██░███         ░██  ░██  ░██    ░██
░██   ░██   ░██░██░██    ░██░██     ░███████  ░██  ░█████████
░██   ░██   ░██░██░██   ░███░██    ░██   ░██  ░██  ░██
░██   ░██   ░██░██ ░█████░██░██     ░█████░██  ░████░███████
                         ░██
                   ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 migration
🟩 seed
🟩 embedding
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/vector-migrate

Versioned changes (migrations) and starting data (seeds) of the vector stores of `@leyyo/vector`,
on the shared engine of `@leyyo/migrate`: forward only, each step once, recorded in the store
itself.

## Steps

A store has no statements to put in files, so every step is code:

```ts
import { vectorMigrations } from '@leyyo/vector-migrate';

vectorMigrations.define({
  connection: 'main',
  version: 2,
  name: 'products-large-model',
  up: async (embeddings) => {
    await embeddings.createCollection('products_v2', { dimension: 3072, metric: 'cosine' });
    // embed the product texts again with the new model into products_v2
  },
});
```

- **What a step does.** `createCollection` (nothing for a collection that exists),
  `dropCollection`, and a re-embedding into a collection of its own when the model or its
  dimension changes; indexes and settings of a store through `native`.
- **History.** On a store with markers (`hasMarkers`: PostgreSQL, SQLite, MongoDB, Couchbase,
  Redis and the stores in the process) the history is a marker (`leyyo-migrate:history`), written
  atomically.
- **One pod.** `migrateLock` of `@leyyo/migrate` holds the run: the lock `migrate:<tech>/<name>`
  in the lock store the application attaches, `LockRecords.create().configure({ store: 'main' }).attach()` of
  `@leyyo/lock-records` or `LockCache.create().configure({ cache: 'main' }).attach()` of `@leyyo/lock-cache` on Redis
  (2026-12-02; a lease marker of the store before, judged by the clocks of the pods). It is judged by the
  clock of the lock store, renewed every 20 seconds (a lease lasts 60) and freed at the end.
  Another pod waits up to 5 minutes, then fails with `MigrateLockTimeoutError`; the lock of a pod
  that died is taken once its lease ends. A lock lost before a step (`MigrateLeaseLostError`)
  stops the run. A run without a lock store stops with a developer error that names what to attach.
- **Stores without markers.** Pinecone, Qdrant, Milvus, Weaviate, Chroma, LanceDB and S3 Vectors
  have no conditional write, so nothing could keep two pods apart: their migrations run only from a
  task (`leyyo run vector.migrate` in a deploy job, one process), and at start they fail with
  `leyyo.vector.migrate.task-only` (decided 2026-11-20). Their history is the record `history` of
  the collection `leyyo_migrations` (a vector of two values, the steps in its metadata).
- **No transaction.** A failing step may leave part of its work done (and not recorded): write
  steps that may run again.

## Running

| How                           | What                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| `leyyo run vector.migrate`    | the migrations of every attached store (`leyyo migrate vector`)                    |
| `leyyo run vector.seed`       | the seeds of `DEPLOY_ENV`                                                          |
| `... --postgres`              | only the PostgreSQL store `main`; `--<tech> [name]` may repeat                     |
| `VECTOR_MIGRATE_ON_START`     | migrations at start (`leyyo start --migrate`), stores with markers                 |
| `VECTOR_SEED_ON_START`        | seeds at start (`leyyo start --seed`), stores with markers                         |
| `VECTOR_MIGRATE_SHOULD_CHECK` | with `VECTOR_MIGRATE_ON_START` off, a check of the history at start, on by default |
| `vectorMigrate.migrate()`     | the same from code; `.seed(...)`                                                   |

A store with migrations opens at start when `VECTOR_MIGRATE_ON_START` is on (its history is its
first call), also one that is not eager; a store without migrations stays closed
until its own first call. The migrations run after `VectorHost` registered the stores, before the
ready stage. `VECTOR_SEED_ON_START` opens nothing at start, unlike `VECTOR_MIGRATE_ON_START`: the
seeds run at the end of bootstrap, a store that has seeds opens on the run's first call on it (its
history marker, before the first step), as on any first use, and a store without seeds stays idle.

A store attached after the migrations of the start ran gets its steps in the same start: one
attached inside a bootstrap hook is migrated (or checked) and seeded at the end of bootstrap, before
the ready stage; one attached inside a ready hook at `verify`, before the application counts as
running; its migrations always before its seeds, and a failing step stops the start (vector-t256).

An optional store (`.optional()`) that is down at start stops nothing: the other stores get their
steps, a warning is logged, and its own run when it is back, the migrations before the seeds,
retried until they succeed (vector-t258). A required one that is down stops the start (vector-t259).

A store attached while the application runs gets nothing by itself, since no start is left to fail,
and a developer warning says so once per store: `leyyo.vector.migrate.late.source`, with `skipped`
(`migrations`, `seeds`), a `hint` and a `fix`; nothing is opened or run for it. Call
`await vectorMigrate.migrate(['--<tech>', name])` (and `vectorMigrate.seed(...)`) after the attach
(vector-t257).

Where the migrations do not run at start (`VECTOR_MIGRATE_ON_START` off, and not a task),
`VectorMigrateHost` checks them instead (`VECTOR_MIGRATE_SHOULD_CHECK`, on by default;
`vectorMigrate.check()` from code): it reads the history of every store that has migrations without
the lock, its marker, or on a store without markers its record of `leyyo_migrations`, looked up with `hasCollection` first, and logs the warning `The history has steps the code does not` (with `versions`
and the code's `latest`) when the history holds a step the code lacks, so a pod of an older image
says its schema is ahead of it (vector-t250). It never creates the history: a missing one reads as
empty. A history that cannot be read is logged at `debug`. The check opens such a store at
start, as the migrations would; turn it off where a store must stay closed until its first call.

## Testing

`VectorMemory` of `@leyyo/vector/testing` keeps its markers in the process, so the migrations of a
test run with no server. The lock takes the memory store of `@leyyo/lock`:
`locks.attachMemory()` before, `locks.$testReset()` after each test.
