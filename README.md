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

_Adapters for loading, querying, and finding similar vectors in vector databases._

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

| Workspace                                                                            | Package                                                                            | What it is                                                                                                                                                      |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [base](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/base)           | [`@leyyo/vector`](https://www.npmjs.com/package/@leyyo/vector)                     | The vector base of the Leyyo platform for Node.js: named stores, collections, upserts and similarity queries with filters, one set of errors and a memory store |
| [testing](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/testing)     | [`@leyyo/vector-testing`](https://www.npmjs.com/package/@leyyo/vector-testing)     | the shared driver tests, on Vitest; a dev dependency of tests only                                                                                              |
| [qdrant](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/qdrant)       | [`@leyyo/vector-qdrant`](https://www.npmjs.com/package/@leyyo/vector-qdrant)       | The Qdrant driver of the Leyyo vector base, on @qdrant/js-client-rest                                                                                           |
| [chroma](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/chroma)       | [`@leyyo/vector-chroma`](https://www.npmjs.com/package/@leyyo/vector-chroma)       | The Chroma driver of the Leyyo vector base, on chromadb                                                                                                         |
| [postgres](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/postgres)   | [`@leyyo/vector-postgres`](https://www.npmjs.com/package/@leyyo/vector-postgres)   | The PostgreSQL (pgvector) driver of the Leyyo vector base, on pg through @leyyo/sql-postgres                                                                    |
| [weaviate](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/weaviate)   | [`@leyyo/vector-weaviate`](https://www.npmjs.com/package/@leyyo/vector-weaviate)   | The Weaviate driver of the Leyyo vector base, on weaviate-client                                                                                                |
| [redis](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/redis)         | [`@leyyo/vector-redis`](https://www.npmjs.com/package/@leyyo/vector-redis)         | The Redis (Redis Query Engine) driver of the Leyyo vector base, on node-redis through @leyyo/cache-redis                                                        |
| [pinecone](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/pinecone)   | [`@leyyo/vector-pinecone`](https://www.npmjs.com/package/@leyyo/vector-pinecone)   | The Pinecone driver of the Leyyo vector base, on @pinecone-database/pinecone                                                                                    |
| [mongo](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/mongo)         | [`@leyyo/vector-mongo`](https://www.npmjs.com/package/@leyyo/vector-mongo)         | The MongoDB (Atlas Vector Search) driver of the Leyyo vector base, on mongodb through @leyyo/document-mongodb                                                   |
| [milvus](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/milvus)       | [`@leyyo/vector-milvus`](https://www.npmjs.com/package/@leyyo/vector-milvus)       | The Milvus driver of the Leyyo vector base, on @zilliz/milvus2-sdk-node                                                                                         |
| [lance](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/lance)         | [`@leyyo/vector-lance`](https://www.npmjs.com/package/@leyyo/vector-lance)         | The LanceDB driver of the Leyyo vector base, in process, on @lancedb/lancedb                                                                                    |
| [faiss](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/faiss)         | [`@leyyo/vector-faiss`](https://www.npmjs.com/package/@leyyo/vector-faiss)         | The Faiss driver of the Leyyo vector base, in process, on faiss-node                                                                                            |
| [sqlite](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/sqlite)       | [`@leyyo/vector-sqlite`](https://www.npmjs.com/package/@leyyo/vector-sqlite)       | The SQLite (sqlite-vec) driver of the Leyyo vector base, in process, on node:sqlite through @leyyo/sql-sqlite                                                   |
| [couchbase](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/couchbase) | [`@leyyo/vector-couchbase`](https://www.npmjs.com/package/@leyyo/vector-couchbase) | The Couchbase (vector indexes of Couchbase 8) driver of the Leyyo vector base, on a store of @leyyo/document-couchbase                                          |
| [aws](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/aws)             | [`@leyyo/vector-aws`](https://www.npmjs.com/package/@leyyo/vector-aws)             | The Amazon S3 Vectors driver of the Leyyo vector base, on @aws-sdk/client-s3vectors                                                                             |
| [langchain](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/langchain) | [`@leyyo/vector-langchain`](https://www.npmjs.com/package/@leyyo/vector-langchain) | LangChain vector stores over the Leyyo vector stores, on @langchain/core                                                                                        |
| [migrate](https://github.com/leyyo-dev/vector-mono/tree/main/workspaces/migrate)     | [`@leyyo/vector-migrate`](https://www.npmjs.com/package/@leyyo/vector-migrate)     | Migrations and seeds of the vector stores on @leyyo/migrate: steps in code under the lock of @leyyo/lock, or from one task on a store without markers           |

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
