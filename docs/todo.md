# Later phases

- **Pinecone suite**: not run yet. Pinecone Local does not take the API version of
  `@pinecone-database/pinecone` 9 (2026-07); run it against Pinecone with `VECTOR_PINECONE_API_KEY`. The
  index is created with the `indexes` API and a dense vector field named `values`; check that the
  data plane writes `values` into it.
- **Couchbase vector indexes**: the suite passes on Couchbase 8 (2026-11-08) with exact
  queries; later the Hyperscale / Composite vector indexes of Couchbase 8 with
  `APPROX_VECTOR_DISTANCE`, instead of exact queries.
- **S3 Vectors suite**: not run yet (no emulator); run it with `VECTOR_AWS_BUCKET` and AWS
  credentials, and check that the euclidean distance is the L2 distance, not its square.
- **OR filters and nested conditions**: a filter tree once a use needs it.
- **Hybrid search, sparse vectors, reranking**: through `native` until then.
- **Batches**: `upsert` sends one request; large loads split by the application.
- **Index options**: HNSW parameters (`m`, `efConstruction`, `ef`) per collection.
- **Metrics**: `vector_queries_total{store, op}`, `vector_query_duration_seconds` with the infra
  phase.
- **Weaviate suite** (2026-11-08): not run after the `dsr` migration; `cr.weaviate.io` did not
  resolve on the developer machine, so `my-weaviate` could not be pulled. Run it with
  `VECTOR_WEAVIATE_HTTP_HOST`, `_HTTP_PORT`, `_GRPC_PORT`.
- **SQLite sharing**: `VectorSqlite` always opens its own connection, since sqlite-vec needs
  `allowExtension` in `.native(...)` and `shareOf` never shares a root with `.native(...)`. Sharing
  would need `shareOf` to compare the `.native(...)` options too (`dsr.5.5` allows it).
