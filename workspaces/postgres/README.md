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

                                ░██
                                ░██
░████████  ░███████  ░███████░████████░████████░██░████░███████  ░███████
░██    ░██░██    ░██░██         ░██  ░██    ░██░███   ░██    ░██░██
░██    ░██░██    ░██ ░███████   ░██  ░██    ░██░██    ░█████████ ░███████
░███   ░██░██    ░██       ░██  ░██  ░██   ░███░██    ░██              ░██
░██░█████  ░███████  ░███████    ░████░█████░██░██     ░███████  ░███████
░██                                         ░██
░██                                   ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 postgres
🟩 pgvector
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/vector-postgres

The PostgreSQL driver of `@leyyo/vector`, with pgvector, on a connection of
`@leyyo/sql-postgres`.

```ts
import { VECTOR_POSTGRES_CONFIG, VectorPostgres } from '@leyyo/vector-postgres';

// VECTOR_POSTGRES_*, or SQL_POSTGRES_* (except the password)
const docs = VectorPostgres.create().configure(VECTOR_POSTGRES_CONFIG).attach();

// or the options in code
VectorPostgres.create('docs')
  .configure({ host, database, user, password, schema: 'vectors' })
  .attach();
```

A collection is a table (`id`, `embedding vector(n)`, `metadata jsonb`) of `schema` (`public` when
missing) with an HNSW index of its metric. Creating a collection creates the `vector` extension when
it is missing, the table, its index and its comment in one transaction; more than 2000 dimensions
(the most pgvector's HNSW index takes) is the developer error `leyyo.vector.postgres.dimension`.

Only a table with that comment (`{"leyyo":"vector",...}`) is a collection, so a table of the
application in the same schema is safe: `hasCollection` is false, `dropCollection` does nothing, and
`createCollection` and every other call on its name fail with `VectorQueryError` (`reason:
'not-a-collection'`; vector-t269). Don't change the comment of a collection. A schema of its own
(`schema: 'vectors'`) avoids the clash of names. **Behaviour change (2026-12-24):** before, such a
table counted as a collection and could be dropped.

A query runs in a transaction that sets `hnsw.ef_search` to its limit (40 at least), and with a filter
on pgvector 0.8 or later `hnsw.iterative_scan` to `strict_order`, so it finds up to its limit also
when the filter drops rows of the index scan. `VECTOR_POSTGRES_*` (`VectorPostgresConfig`) is the
config of `@leyyo/sql-postgres` under its own prefix: a key that is not set falls back to
`SQL_POSTGRES_*`, except the password. When it opens, the store shares an attached `SqlPostgres`
with the same connection parameters (and no `.native(...)`; `schema` and `timeoutMs` don't count),
or opens one of its own, which it closes with itself; a shared one stays its own host's.

A store opens on its first call (an upsert, a query, a ping); `eager` (`VECTOR_POSTGRES_EAGER`,
which falls back to `SQL_POSTGRES_EAGER` like the other keys, or `VECTOR_EAGER` for every store,
which wins) opens it at bootstrap. So `SQL_POSTGRES_EAGER=true` makes this store eager too, unless
`VECTOR_POSTGRES_EAGER` says otherwise. Its config is read and checked at bootstrap either way, and
`.native` exists once it is open (after its first call or `await store.connect()`).

## Transport security

The connection is the one of `@leyyo/sql-postgres` (2.0.25 or later), so its transport policy
applies when it opens (common-1660): TLS on and the certificate verified by default off loopback;
`ssl: false` off loopback is refused unless the connection has an exception,
`insecure: { reason }` or `VECTOR_POSTGRES_INSECURE_REASON` (else `SQL_POSTGRES_INSECURE_REASON`),
passed on to `SqlPostgres` (vector-t245).

**Behaviour change (2026-12-02, common-1660):** before, a host off loopback without `ssl` went
without TLS. See "Behaviour change" in the README of `@leyyo/sql-postgres`.

<!-- lists:start -->

## Markers

The table `leyyo_vector_markers` (`key text PRIMARY KEY, value text NOT NULL`) in the store's
schema keeps the markers (`getMarker`, `setMarkerIf`): small keyed texts for leases and locks across
processes, not vector records. It is made at the first marker call. Every write is one statement
counted by its rows: a create is `INSERT ... ON CONFLICT DO NOTHING`, a change or a removal an
`UPDATE` / `DELETE` on the key and the value expected, so of two processes that read the same value
only one writes.

## Environment variables

| Key                                       | Type                 | Default                                              | Secret | Aliases      |
| ----------------------------------------- | -------------------- | ---------------------------------------------------- | ------ | ------------ |
| `VECTOR_POSTGRES_HOST`                    | text                 | (required), else `SQL_POSTGRES_HOST`                 |        | `PGHOST`     |
| `VECTOR_POSTGRES_PORT`                    | integer \| undefined | (optional), else `SQL_POSTGRES_PORT`                 |        | `PGPORT`     |
| `VECTOR_POSTGRES_DATABASE`                | text                 | (required), else `SQL_POSTGRES_DATABASE`             |        | `PGDATABASE` |
| `VECTOR_POSTGRES_USER`                    | text                 | (required), else `SQL_POSTGRES_USER`                 |        | `PGUSER`     |
| `VECTOR_POSTGRES_PASSWORD`                | text \| undefined    | (optional)                                           | secret |              |
| `VECTOR_POSTGRES_POOL_MIN`                | integer \| undefined | (optional), else `SQL_POSTGRES_POOL_MIN`             |        |              |
| `VECTOR_POSTGRES_POOL_MAX`                | integer \| undefined | (optional), else `SQL_POSTGRES_POOL_MAX`             |        |              |
| `VECTOR_POSTGRES_POOL_IDLE_TIMEOUT_MS`    | integer \| undefined | (optional), else `SQL_POSTGRES_POOL_IDLE_TIMEOUT_MS` |        |              |
| `VECTOR_POSTGRES_POOL_ACQUIRE_TIMEOUT_MS` | integer              | `15000`, else `SQL_POSTGRES_POOL_ACQUIRE_TIMEOUT_MS` |        |              |
| `VECTOR_POSTGRES_CONNECT_TIMEOUT_MS`      | integer              | `10000`, else `SQL_POSTGRES_CONNECT_TIMEOUT_MS`      |        |              |
| `VECTOR_POSTGRES_STATEMENT_TIMEOUT_MS`    | integer              | `300000`, else `SQL_POSTGRES_STATEMENT_TIMEOUT_MS`   |        |              |
| `VECTOR_POSTGRES_STREAM_IDLE_TIMEOUT_MS`  | integer              | `60000`, else `SQL_POSTGRES_STREAM_IDLE_TIMEOUT_MS`  |        |              |
| `VECTOR_POSTGRES_SSL`                     | boolean \| undefined | (optional), else `SQL_POSTGRES_SSL`                  |        |              |
| `VECTOR_POSTGRES_INSECURE_REASON`         | text \| undefined    | (optional), else `SQL_POSTGRES_INSECURE_REASON`      |        |              |
| `VECTOR_POSTGRES_SCHEMA`                  | text \| undefined    | (optional), else `SQL_POSTGRES_SCHEMA`               |        |              |
| `VECTOR_POSTGRES_TIMEOUT_MS`              | integer \| undefined | (optional), else `SQL_POSTGRES_TIMEOUT_MS`           |        |              |
| `VECTOR_POSTGRES_EAGER`                   | boolean \| undefined | (optional), else `SQL_POSTGRES_EAGER`                |        |              |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                              | Message                                           |
| --------------------------------- | ------------------------------------------------- |
| `leyyo.vector.postgres.dimension` | pgvector indexes vectors of up to 2000 dimensions |

## Literals

The package defines no literals.

<!-- lists:end -->
