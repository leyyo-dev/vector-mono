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
on a store of `@leyyo/document-mongodb`.

```ts
import { VECTOR_MONGO_CONFIG, VectorMongo } from '@leyyo/vector-mongo';

// VECTOR_MONGO_*, or DOCUMENT_MONGODB_* (except the URL and the password)
const docs = VectorMongo.create().configure(VECTOR_MONGO_CONFIG).attach();

// or the options in code, with the MongoDB client's options
VectorMongo.create('docs')
  .configure({ url, database: 'app', indexWaitMs: 120_000 })
  .native({ maxPoolSize: 20 })
  .attach();
```

A record is the document `{ _id, embedding, metadata }`; the collection has the search index
`vector`, with the declared fields as filters, and creating it waits until it is queryable
(`indexWaitMs`, 60 s by default). Search indexes catch up in the background. `VECTOR_MONGO_*`
(`VectorMongoConfig`) is the config of `@leyyo/document-mongodb` under its own prefix: a key that is
not set falls back to `DOCUMENT_MONGODB_*`, except its secrets (`VECTOR_MONGO_URL` is set on its
own). At bootstrap the store shares an attached `DocumentMongodb` with the same parameters (and no
`.native(...)`; `indexWaitMs` and `timeoutMs` don't count), or opens one of its own with the options
of `.native(...)`, which it closes with itself; a shared one stays its own host's.

<!-- lists:start -->

## Environment variables

| Key                          | Type                 | Default                                        | Secret | Aliases |
| ---------------------------- | -------------------- | ---------------------------------------------- | ------ | ------- |
| `VECTOR_MONGO_URL`           | text                 | (required)                                     | secret |         |
| `VECTOR_MONGO_DATABASE`      | text                 | (required), else `DOCUMENT_MONGODB_DATABASE`   |        |         |
| `VECTOR_MONGO_USERNAME`      | text \| undefined    | (optional), else `DOCUMENT_MONGODB_USERNAME`   |        |         |
| `VECTOR_MONGO_PASSWORD`      | text \| undefined    | (optional)                                     | secret |         |
| `VECTOR_MONGO_SCAN_LIMIT`    | integer \| undefined | (optional), else `DOCUMENT_MONGODB_SCAN_LIMIT` |        |         |
| `VECTOR_MONGO_INDEX_WAIT_MS` | integer \| undefined | (optional)                                     |        |         |
| `VECTOR_MONGO_TIMEOUT_MS`    | integer \| undefined | (optional)                                     |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
