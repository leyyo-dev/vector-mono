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

░██                                        ░██                 ░██
░██                                        ░██
░██ ░██████  ░████████  ░████████ ░███████ ░████████  ░██████  ░██░████████
░██      ░██ ░██    ░██░██    ░██░██    ░██░██    ░██      ░██ ░██░██    ░██
░██ ░███████ ░██    ░██░██    ░██░██       ░██    ░██ ░███████ ░██░██    ░██
░██░██   ░██ ░██    ░██░██   ░███░██    ░██░██    ░██░██   ░██ ░██░██    ░██
░██ ░█████░██░██    ░██ ░█████░██ ░███████ ░██    ░██ ░█████░██░██░██    ░██
                              ░██
                        ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 langchain

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-langchain

LangChain vector stores over the Leyyo vector stores, so retrievers and chains of LangChain run on
any driver. `@langchain/core` is a peer dependency.

```ts
import { LangChainVectorStore } from '@leyyo/vector-langchain';

const store = new LangChainVectorStore(embeddings, { store: 'docs', collection: 'articles' });
await store.addDocuments(documents);
const retriever = store.asRetriever(5);
```

A document is a record: its id (or a new UUID), its embedding, its metadata and its text in the
field `textKey` (`text`). Metadata that is not a flat text, number or boolean is left out. A filter
is a `VectorFilter`; the score of a match is its distance, lower is closer.
