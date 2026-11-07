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
          ░██
 ░███████ ░████████ ░██░████░███████ ░█████████████  ░██████
░██    ░██░██    ░██░███   ░██    ░██░██   ░██   ░██      ░██
░██       ░██    ░██░██    ░██    ░██░██   ░██   ░██ ░███████
░██    ░██░██    ░██░██    ░██    ░██░██   ░██   ░██░██   ░██
 ░███████ ░██    ░██░██     ░███████ ░██   ░██   ░██ ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 chroma

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-chroma

The Chroma driver of `@leyyo/vector`, on `chromadb`. Applications import the client from here
(`chroma`).

```ts
import { ChromaVectorStore } from '@leyyo/vector-chroma';

ChromaVectorStore.create('docs').chroma({ host: 'localhost', port: 8000 }).attach();
```

A collection is a Chroma collection without an embedding function. An upsert replaces a known
record (delete and add), since Chroma's own upsert merges metadata.
