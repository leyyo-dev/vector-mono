# Later phases

- **Milvus suite**: not run yet; the local Milvus standalone (embedded etcd) did not stay up on
  the overloaded Docker host. Run it with `MILVUS_ADDRESS`.
- **Pinecone suite**: not run yet. Pinecone Local does not take the API version of
  `@pinecone-database/pinecone` 9 (2026-07); run it against Pinecone with `PINECONE_API_KEY`. The
  index is created with the `indexes` API and a dense vector field named `values`; check that the
  data plane writes `values` into it.
- **More drivers** (proposed, see `workspaces.md`): Couchbase 8 vector indexes on
  `@leyyo/document-couchbase`, OpenSearch k-NN, Elasticsearch, sqlite-vec on `node:sqlite`,
  Amazon S3 Vectors.
- **OR filters and nested conditions**: a filter tree once a use needs it.
- **Hybrid search, sparse vectors, reranking**: through `native` until then.
- **Batches**: `upsert` sends one request; large loads split by the application.
- **Index options**: HNSW parameters (`m`, `efConstruction`, `ef`) per collection.
- **Metrics**: `vector_queries_total{store, op}`, `vector_query_duration_seconds` with the infra
  phase.
