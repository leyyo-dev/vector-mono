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

          ░██

░████████ ░██░████████  ░███████  ░███████  ░███████ ░████████  ░███████
░██    ░██░██░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██░██    ░██
░██    ░██░██░██    ░██░█████████░██       ░██    ░██░██    ░██░█████████
░███   ░██░██░██    ░██░██       ░██    ░██░██    ░██░██    ░██░██
░██░█████ ░██░██    ░██ ░███████  ░███████  ░███████ ░██    ░██ ░███████
░██
░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 pinecone

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-pinecone

The Pinecone driver of `@leyyo/vector`, on `@pinecone-database/pinecone`. Applications import the
client from here (`pinecone`).

```ts
import { PineconeVectorStore } from '@leyyo/vector-pinecone';

PineconeVectorStore.create('docs').pinecone({ apiKey }).attach();
```

A collection is a Pinecone index (`my_docs` is `my-docs`), created managed on AWS `us-east-1`
unless `deployment` says otherwise, and waited for until it is ready. Pinecone is eventually
consistent: a written record may take a moment to show.
