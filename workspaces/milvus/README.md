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

               ░██░██
                  ░██
░█████████████ ░██░██░██    ░██░██    ░██ ░███████
░██   ░██   ░██░██░██░██    ░██░██    ░██░██
░██   ░██   ░██░██░██ ░██  ░██ ░██    ░██ ░███████
░██   ░██   ░██░██░██  ░██░██  ░██   ░███       ░██
░██   ░██   ░██░██░██   ░███    ░█████░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 milvus
🟩 zilliz

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-milvus

The Milvus driver of `@leyyo/vector`, on `@zilliz/milvus2-sdk-node`; Zilliz Cloud too.
Applications import the client from here (`milvus`).

```ts
import { MilvusVectorStore } from '@leyyo/vector-milvus';

MilvusVectorStore.create('docs').milvus({ address: 'localhost:19530', token }).attach();
```

A collection has the fields `id` (VarChar), `embedding` and `metadata` (JSON), an HNSW index of
its metric, and is loaded when it is created; reads and queries run with strong consistency.
