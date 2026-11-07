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

                 ░██                             ░██
                 ░██                             ░██
 ░████████ ░████████░██░████░██████  ░████████░████████
░██    ░██░██    ░██░███         ░██ ░██    ░██  ░██
░██    ░██░██    ░██░██     ░███████ ░██    ░██  ░██
░██   ░███░██   ░███░██    ░██   ░██ ░██    ░██  ░██
 ░█████░██ ░█████░██░██     ░█████░██░██    ░██   ░████
       ░██
       ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 qdrant

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-qdrant

The Qdrant driver of `@leyyo/vector`, on `@qdrant/js-client-rest`. Applications import the
client from here (`qdrant`) and never install it themselves.

```ts
import { QdrantVectorStore } from '@leyyo/vector-qdrant';

QdrantVectorStore.create('docs').qdrant({ url: 'http://localhost:6333', apiKey }).attach();
```

A collection is a Qdrant collection; the declared fields get payload indexes. An id that is not a
UUID becomes a UUID v5 of it, kept in the payload. A `cosine` collection keeps its vectors at unit
length, so they come back normalized.
