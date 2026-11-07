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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-postgres

The PostgreSQL driver of `@leyyo/vector`, with pgvector, over a database of
`@leyyo/sql-postgres`.

```ts
import { PostgresDatabase } from '@leyyo/sql-postgres';
import { PostgresVectorStore } from '@leyyo/vector-postgres';

PostgresDatabase.create('main').sql({ host, database, user, password }).attach();
PostgresVectorStore.create('docs').database('main').postgres({ schema: 'vectors' }).attach();
```

A collection is a table (`id`, `embedding vector(n)`, `metadata jsonb`) with an HNSW index of its
metric. Creating a collection creates the `vector` extension when it is missing. The pool belongs
to the SQL database: closing the vector store leaves it open.
