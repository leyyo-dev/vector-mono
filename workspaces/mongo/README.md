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

░█████████████  ░███████ ░████████  ░████████ ░███████
░██   ░██   ░██░██    ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██   ░███░██    ░██
░██   ░██   ░██ ░███████ ░██    ░██ ░█████░██ ░███████
                                          ░██
                                    ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 mongodb
🟩 atlas

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-mongo

The MongoDB driver of `@leyyo/vector`, on its vector search (Atlas, or MongoDB 8.2+ with `mongot`),
over a store of `@leyyo/document-mongodb`.

```ts
import { MongoStore } from '@leyyo/document-mongodb';
import { MongoVectorStore } from '@leyyo/vector-mongo';

MongoStore.create('main').mongo({ url, database: 'app' }).attach();
MongoVectorStore.create('docs').store('main').attach();
```

A record is the document `{ _id, embedding, metadata }`; the collection has the search index
`vector`, with the declared fields as filters, and creating it waits until it is queryable. Search
indexes catch up in the background.
