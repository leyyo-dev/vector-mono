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

    ░████         ░██
   ░██
░████████░██████  ░██ ░███████░███████
   ░██        ░██ ░██░██     ░██
   ░██   ░███████ ░██ ░███████░███████
   ░██  ░██   ░██ ░██       ░██     ░██
   ░██   ░█████░██░██ ░███████░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 faiss

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-faiss

The Faiss driver of `@leyyo/vector`, in the process, on `faiss-node`. Applications import it from
here (`faiss`).

```ts
import { FaissVectorStore } from '@leyyo/vector-faiss';

FaissVectorStore.create('docs').faiss({ folder: './data/faiss' }).attach(); // {} for memory only
```

Every collection is an exact flat index, built again on the first query after a change. Faiss has
no filters, so queries take none. With a folder, the collections are read at connect and written
at close.
