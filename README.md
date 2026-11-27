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

░█████████████  ░███████ ░████████  ░███████
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██ ░███████ ░██    ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 monorepo

🟦 typescript

🟥 x-monorepo

# @leyyo/vector-mono

Vector databases of the Leyyo platform for Node.js: the vector base and its drivers. A store is
named, set up the same way for every database, opens on its first call (at bootstrap when it is
eager) and closes at shutdown, and is injected into services. It creates collections, writes records
and finds the closest ones with filters; everything else goes through the library's own client
(`native`). Errors of every library come out as the same error classes, distances in the same form.
Each workspace versions on its own.

| Workspace | Folder                 | Package                   | What it is                                                                                                                                                                               |
| --------- | ---------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| base      | `workspaces/base`      | `@leyyo/vector`           | The vector base of the Leyyo platform for Node.js: named stores, collections, upserts and similarity queries with filters, one set of errors, a memory store and the shared driver tests |
| qdrant    | `workspaces/qdrant`    | `@leyyo/vector-qdrant`    | The Qdrant driver of the Leyyo vector base, on @qdrant/js-client-rest                                                                                                                    |
| chroma    | `workspaces/chroma`    | `@leyyo/vector-chroma`    | The Chroma driver of the Leyyo vector base, on chromadb                                                                                                                                  |
| postgres  | `workspaces/postgres`  | `@leyyo/vector-postgres`  | The PostgreSQL (pgvector) driver of the Leyyo vector base, on pg through @leyyo/sql-postgres                                                                                             |
| weaviate  | `workspaces/weaviate`  | `@leyyo/vector-weaviate`  | The Weaviate driver of the Leyyo vector base, on weaviate-client                                                                                                                         |
| redis     | `workspaces/redis`     | `@leyyo/vector-redis`     | The Redis (Redis Query Engine) driver of the Leyyo vector base, on node-redis through @leyyo/cache-redis                                                                                 |
| pinecone  | `workspaces/pinecone`  | `@leyyo/vector-pinecone`  | The Pinecone driver of the Leyyo vector base, on @pinecone-database/pinecone                                                                                                             |
| mongo     | `workspaces/mongo`     | `@leyyo/vector-mongo`     | The MongoDB (Atlas Vector Search) driver of the Leyyo vector base, on mongodb through @leyyo/document-mongodb                                                                            |
| milvus    | `workspaces/milvus`    | `@leyyo/vector-milvus`    | The Milvus driver of the Leyyo vector base, on @zilliz/milvus2-sdk-node                                                                                                                  |
| lance     | `workspaces/lance`     | `@leyyo/vector-lance`     | The LanceDB driver of the Leyyo vector base, in process, on @lancedb/lancedb                                                                                                             |
| faiss     | `workspaces/faiss`     | `@leyyo/vector-faiss`     | The Faiss driver of the Leyyo vector base, in process, on faiss-node                                                                                                                     |
| sqlite    | `workspaces/sqlite`    | `@leyyo/vector-sqlite`    | The SQLite (sqlite-vec) driver of the Leyyo vector base, in process, on node:sqlite through @leyyo/sql-sqlite                                                                            |
| couchbase | `workspaces/couchbase` | `@leyyo/vector-couchbase` | The Couchbase (vector indexes of Couchbase 8) driver of the Leyyo vector base, on a store of @leyyo/document-couchbase                                                                   |
| aws       | `workspaces/aws`       | `@leyyo/vector-aws`       | The Amazon S3 Vectors driver of the Leyyo vector base, on @aws-sdk/client-s3vectors                                                                                                      |
| langchain | `workspaces/langchain` | `@leyyo/vector-langchain` | LangChain vector stores over the Leyyo vector stores, on @langchain/core                                                                                                                 |
| migrate   | `workspaces/migrate`   | `@leyyo/vector-migrate`   | Migrations and seeds of the vector stores on @leyyo/migrate: steps in code under a lease marker, or from one task on a store without markers                                             |

The packages planned are in `workspaces.md`, the design in `docs/design.md`.

## Commands

| Command                    | What it does                                                           |
| -------------------------- | ---------------------------------------------------------------------- |
| `npm run check`            | typecheck, lint, format check, knip and the tests                      |
| `npm run build`            | builds every workspace into its `dist/`                                |
| `npm test`                 | runs the tests; a server's suite runs only when its address is set     |
| `npm run test:dist`        | runs the tests against the built `dist/` output                        |
| `npm run fix`              | formats and fixes lint problems                                        |
| `leyyo commit "<message>"` | commits everything, raising the version of every workspace when needed |
| `leyyo publish`            | pushes, tests, builds and publishes every workspace the registry lacks |
