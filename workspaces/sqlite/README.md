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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-sqlite

The SQLite driver of `@leyyo/vector`, in the process, with sqlite-vec on the `node:sqlite` of
`@leyyo/sql-sqlite`. Applications import sqlite-vec from here (`sqliteVec`).

```ts
import { SqliteDatabase } from '@leyyo/sql-sqlite';
import { SqliteVectorStore } from '@leyyo/vector-sqlite';

SqliteDatabase.create('local')
  .sql({ file: './data/app.db' })
  .sqlite({ allowExtension: true })
  .attach();
SqliteVectorStore.create('docs').database('local').attach();
```

A collection is a table (`id`, `embedding`, `metadata` as JSON) with a row in
`leyyo_vector_collections`; queries are exact and filters run on the JSON. sqlite-vec has no dot
product: collections are `cosine` or `euclidean`. Connecting loads the extension, so the database
must allow extensions.
