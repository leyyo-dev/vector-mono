# Later phases

- **Milvus suite**: not run yet; the local Milvus standalone (embedded etcd) did not stay up on
  the overloaded Docker host. Run it with `MILVUS_ADDRESS`.
- **Pinecone suite**: not run yet. Pinecone Local does not take the API version of
  `@pinecone-database/pinecone` 9 (2026-07); run it against Pinecone with `PINECONE_API_KEY`. The
  index is created with the `indexes` API and a dense vector field named `values`; check that the
  data plane writes `values` into it.
- **Couchbase suite**: not run yet; it needs Couchbase 8 (`VECTOR_DISTANCE`), and the local
  server is community 7.6. Run it with `COUCHBASE_VECTOR_URL` and check the distance forms of
  `COSINE`, `L2` and `DOT`. Later: the Hyperscale / Composite vector indexes of Couchbase 8 with
  `APPROX_VECTOR_DISTANCE`, instead of exact queries.
- **S3 Vectors suite**: not run yet (no emulator); run it with `S3_VECTORS_BUCKET` and AWS
  credentials, and check that the euclidean distance is the L2 distance, not its square.
- **OR filters and nested conditions**: a filter tree once a use needs it.
- **Hybrid search, sparse vectors, reranking**: through `native` until then.
- **Batches**: `upsert` sends one request; large loads split by the application.
- **Index options**: HNSW parameters (`m`, `efConstruction`, `ef`) per collection.
- **Metrics**: `vector_queries_total{store, op}`, `vector_query_duration_seconds` with the infra
  phase.
