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
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 embeddings
🟩 similarity-search

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector

The vector base of the Leyyo platform: named stores, collections, upserts and similarity queries
with filters, one set of errors, one form of distance, a memory store and the shared driver tests
(`@leyyo/vector/testing`). Drivers extend `VectorStore`; the application attaches them and injects
them with `@InjectVector`.

```ts
import { InjectVector, MemoryVectorStore, type VectorStore } from '@leyyo/vector';

MemoryVectorStore.create('docs').memory().attach();

class SearchService {
  @InjectVector('docs') accessor docs!: VectorStore;

  async similar(vector: number[]) {
    await this.docs.createCollection('articles', { dimension: 3, fields: { lang: 'string' } });
    return this.docs.query('articles', {
      vector,
      limit: 5,
      filter: [{ name: 'lang', op: 'eq', values: ['en'] }],
    });
  }
}
```

The memory implementation is `MemoryVectorStore`: it searches every record and is as strict as
the strictest store. Distances are lower-is-closer for every driver: `cosine` is
`1 - cosine similarity`, `euclidean` the L2 distance, `dot` the negative dot product.

## Health and metrics

When the application has imported `@leyyo/app-infra`, `VectorHost` gives every store a
non-critical health check, `vector-<name>` (`ping()`), and `vectorMetrics` measures the operations
on the metrics endpoint:

| Metric                              | Labels                       |
| ----------------------------------- | ---------------------------- |
| `vector_operations_total`           | `connection`, `op`, `result` |
| `vector_operation_duration_seconds` | `connection`, `op`           |

`op` is `connect`, `ping` (the health check), `has-collection`, `create-collection`,
`drop-collection`, `upsert`, `get`, `delete`, `query` or `count`; `result` is `ok`, `not-found` (a
`get` that found none of its ids) or `error`. They are measured in the base, so every driver has
them. The labels never hold a collection, an id, a vector or a filter. Without `@leyyo/app-infra`
nothing is measured. `vectorMetrics` is not `metrics` of a store, which lists its distance metrics.
