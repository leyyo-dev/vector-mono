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

                    ░██░██   ░██
                    ░██      ░██
 ░███████  ░████████░██░██░████████░███████
░██       ░██    ░██░██░██   ░██  ░██    ░██
 ░███████ ░██    ░██░██░██   ░██  ░█████████
       ░██░██   ░███░██░██   ░██  ░██
 ░███████  ░█████░██░██░██    ░████░███████
                 ░██
                 ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 sqlite
🟩 sqlite-vec
🟩 experimental
🟩 node-only

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

Runtime: Node.js only (@leyyo/sql-sqlite).

# @leyyo/vector-sqlite

The SQLite driver of `@leyyo/vector`, in the process, with sqlite-vec on the `node:sqlite` of
`@leyyo/sql-sqlite`. Applications import sqlite-vec from its `/sdk` entry (`import { sqliteVec }
from '@leyyo/vector-sqlite/sdk'`) and never install it themselves; the main entry exports no
library, so importing the driver loads none.

```ts
import { VECTOR_SQLITE_CONFIG, VectorSqlite } from '@leyyo/vector-sqlite';

// VECTOR_SQLITE_*, or SQL_SQLITE_*
const docs = VectorSqlite.create().configure(VECTOR_SQLITE_CONFIG).attach();

// or the options in code, with node:sqlite's own options
VectorSqlite.create('local')
  .configure({ file: './data/vectors.db' })
  .native({ timeout: 1000 })
  .attach();
```

A collection is a table (`id`, `embedding`, `metadata` as JSON) with a row in
`leyyo_vector_collections`; queries are exact and filters run on the JSON. sqlite-vec has no dot
product: collections are `cosine` or `euclidean`. `VECTOR_SQLITE_*` (`VectorSqliteConfig`) is the
config of `@leyyo/sql-sqlite` under its own prefix: a key that is not set falls back to
`SQL_SQLITE_*`. The store always opens a connection of its own with extensions allowed, loads
sqlite-vec into it and closes it with itself; it never shares an attached `SqlSqlite`, which
does not allow extensions (vector-t203). A `:memory:` database lives as long as the store's connection.

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_SQLITE_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { sqliteVec } from
'@leyyo/vector-sqlite'` changes it to `import { sqliteVec } from '@leyyo/vector-sqlite/sdk'`.

<!-- lists:start -->

## Markers

The table `leyyo_vector_markers` (`key TEXT PRIMARY KEY, value TEXT NOT NULL`) keeps the markers
(`getMarker`, `setMarkerIf`): small keyed texts for leases and locks across processes on one file,
not vector records. It is made at the first marker call. Every write is one statement counted by
its changes (`INSERT ... ON CONFLICT DO NOTHING`, `UPDATE` / `DELETE` on the key and the value
expected) under SQLite's write lock of the file; a process that finds the lock taken waits up to
the `timeout` of `.native(...)`, then fails with `SQLITE_BUSY`, a `VectorTimeoutError`. A `:memory:` database shares its
markers with no other process.

## Environment variables

| Key                                    | Type                 | Default                                             | Secret | Aliases |
| -------------------------------------- | -------------------- | --------------------------------------------------- | ------ | ------- |
| `VECTOR_SQLITE_FILE`                   | text                 | (required), else `SQL_SQLITE_FILE`                  |        |         |
| `VECTOR_SQLITE_IS_READ_ONLY`           | boolean              | `false`, else `SQL_SQLITE_IS_READ_ONLY`             |        |         |
| `VECTOR_SQLITE_ACQUIRE_TIMEOUT_MS`     | integer              | `60000`, else `SQL_SQLITE_ACQUIRE_TIMEOUT_MS`       |        |         |
| `VECTOR_SQLITE_BUSY_TIMEOUT_MS`        | integer              | `5000`, else `SQL_SQLITE_BUSY_TIMEOUT_MS`           |        |         |
| `VECTOR_SQLITE_SECOND_LIBRARY_REASON`  | text \| undefined    | (optional), else `SQL_SQLITE_SECOND_LIBRARY_REASON` |        |         |
| `VECTOR_SQLITE_STREAM_IDLE_TIMEOUT_MS` | integer              | `60000`, else `SQL_SQLITE_STREAM_IDLE_TIMEOUT_MS`   |        |         |
| `VECTOR_SQLITE_TIMEOUT_MS`             | integer \| undefined | (optional), else `SQL_SQLITE_TIMEOUT_MS`            |        |         |
| `VECTOR_SQLITE_EAGER`                  | boolean \| undefined | (optional), else `SQL_SQLITE_EAGER`                 |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                             | Message                                              |
| -------------------------------- | ---------------------------------------------------- |
| `leyyo.vector.sqlite.no-vec`     | sqlite-vec cannot be loaded into the SQLite database |
| `leyyo.vector.sqlite.not-loaded` | The SQLite library is loaded when a store opens      |

## Literals

The package defines no literals.

<!-- lists:end -->
