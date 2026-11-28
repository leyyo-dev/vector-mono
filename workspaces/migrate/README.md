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
- **History and lease.** On a store with markers (`hasMarkers`: PostgreSQL, SQLite, MongoDB,
  Couchbase, Redis and the stores in the process) the history and the lease are two markers
  (`leyyo-migrate:history`, `leyyo-migrate:lease`), written atomically: of several pods that start
  together one runs the steps and the others wait up to 5 minutes (`MigrateLockTimeoutError`); the
  lease of a pod that died is taken over once its time is up.
- **Stores without markers.** Pinecone, Qdrant, Milvus, Weaviate, Chroma, LanceDB and S3 Vectors
  have no conditional write, so nothing could keep two pods apart: their migrations run only from a
  task (`leyyo run vector.migrate` in a deploy job, one process), and at start they fail with
  `leyyo.vector.migrate.task-only` (decided 2026-11-20). Their history is the record `history` of
  the collection `leyyo_migrations` (a vector of two values, the steps in its metadata).
- **No transaction.** A failing step may leave part of its work done (and not recorded): write
  steps that may run again.

## Running

| How                        | What                                                               |
| -------------------------- | ------------------------------------------------------------------ |
| `leyyo run vector.migrate` | the migrations of every attached store (`leyyo migrate vector`)    |
| `leyyo run vector.seed`    | the seeds of `DEPLOY_ENV`                                          |
| `... --postgres`           | only the PostgreSQL store `main`; `--<tech> [name]` may repeat     |
| `VECTOR_MIGRATE_ON_START`  | migrations at start (`leyyo start --migrate`), stores with markers |
| `VECTOR_SEED_ON_START`     | seeds at start (`leyyo start --seed`), stores with markers         |
| `vectorMigrate.migrate()`  | the same from code; `.seed(...)`                                   |

A store with migrations opens at start when `VECTOR_MIGRATE_ON_START` is on (its lease or its
history is its first call), also one that is not eager; a store without migrations stays closed
until its own first call. The migrations run after `VectorHost` registered the stores, before the
ready stage. `VECTOR_SEED_ON_START` opens nothing at start, unlike `VECTOR_MIGRATE_ON_START`: the
seeds run at the end of bootstrap, a store that has seeds opens on the run's first call on it (its
history marker, before the first step), as on any first use, and a store without seeds stays idle.

## Testing

`VectorMemory` of `@leyyo/vector/testing` keeps its markers in the process, so the migrations of a
test run with no server.
