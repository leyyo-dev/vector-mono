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

                                        ░██       ░██
                                        ░██       ░██
 ░███████  ░███████ ░██    ░██ ░███████ ░████████ ░████████  ░██████  ░███████  ░███████
░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██      ░██░██       ░██    ░██
░██       ░██    ░██░██    ░██░██       ░██    ░██░██    ░██ ░███████ ░███████ ░█████████
░██    ░██░██    ░██░██   ░███░██    ░██░██    ░██░███   ░██░██   ░██       ░██░██
 ░███████  ░███████  ░█████░██ ░███████ ░██    ░██░██░█████  ░█████░██░███████  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 couchbase

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-couchbase

The Couchbase driver of `@leyyo/vector`, for Couchbase 8 (SQL++ `VECTOR_DISTANCE`), over a store of
`@leyyo/document-couchbase`.

```ts
import { CouchbaseStore } from '@leyyo/document-couchbase';
import { CouchbaseVectorStore } from '@leyyo/vector-couchbase';

CouchbaseStore.create('main').couchbase({ url, username, password, bucket: 'app' }).attach();
CouchbaseVectorStore.create('docs').store('main').attach();
```

A collection is a Couchbase collection of the store's scope with a primary index; a record is the
document `{ embedding, metadata }` under its id, and `leyyo_vector_collections` keeps the dimension
and metric of every collection. Queries are exact, with `request_plus` consistency.
