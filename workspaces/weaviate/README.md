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

                                             ░██           ░██
                                                           ░██
░██    ░██    ░██ ░███████ ░██████ ░██    ░██░██ ░██████░████████░███████
░██    ░██    ░██░██    ░██     ░██░██    ░██░██      ░██  ░██  ░██    ░██
 ░██  ░████  ░██ ░█████████░███████ ░██  ░██ ░██ ░███████  ░██  ░█████████
  ░██░██ ░██░██  ░██      ░██   ░██  ░██░██  ░██░██   ░██  ░██  ░██
   ░███   ░███    ░███████ ░█████░██  ░███   ░██ ░█████░██  ░████░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 weaviate

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-weaviate

The Weaviate driver of `@leyyo/vector`, on `weaviate-client`. Applications import the client from
here (`weaviate`).

```ts
import { WeaviateVectorStore } from '@leyyo/vector-weaviate';

WeaviateVectorStore.create('docs')
  .weaviate({ httpHost: 'localhost', httpPort: 8080, grpcHost: 'localhost', grpcPort: 50051 })
  .attach();
```

A collection is a Weaviate collection with a self-provided vector; its name starts with a capital
letter there (`articles` is `Articles`). An id that is not a UUID becomes a UUID v5 of it, kept in
the property `_leyyoId`.
