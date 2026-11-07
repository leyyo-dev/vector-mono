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
░██ ░██████  ░████████  ░███████  ░███████
░██      ░██ ░██    ░██░██    ░██░██    ░██
░██ ░███████ ░██    ░██░██       ░█████████
░██░██   ░██ ░██    ░██░██    ░██░██
░██ ░█████░██░██    ░██ ░███████  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 lancedb

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-lance

The LanceDB driver of `@leyyo/vector`, in the process, on `@lancedb/lancedb`. Applications import
LanceDB and Arrow from here (`lancedb`, `arrow`).

```ts
import { LanceVectorStore } from '@leyyo/vector-lance';

LanceVectorStore.create('docs').lance({ uri: './data/vectors' }).attach(); // or memory://, s3://
```

A collection is a table with `id`, `vector`, `metadata` (JSON) and a column per declared field,
which filters use.
