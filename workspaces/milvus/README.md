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
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental — 0.x, no stability promise yet.

# @leyyo/vector-milvus

The Milvus driver of `@leyyo/vector`, on `@zilliz/milvus2-sdk-node`; Zilliz Cloud too. Applications
import the client from its `/sdk` entry (`import { milvus } from '@leyyo/vector-milvus/sdk'`) and
never install it themselves; the main entry exports no library, so importing the driver loads none.

```ts
import { VECTOR_MILVUS_CONFIG, VectorMilvus } from '@leyyo/vector-milvus';

VectorMilvus.configure(VECTOR_MILVUS_CONFIG); // reads VECTOR_MILVUS_*
VectorMilvus.create('docs')
  .configure({ address: 'localhost:19530', token })
  .native({ tls: { rootCertPath } })
  .attach();
```

| Key                        | Field       | Notes                                              |
| -------------------------- | ----------- | -------------------------------------------------- |
| `VECTOR_MILVUS_ADDRESS`    | `address`   | required; `host:19530` or a Zilliz endpoint        |
| `VECTOR_MILVUS_TOKEN`      | `token`     | secret; `user:password` or a Zilliz API key        |
| `VECTOR_MILVUS_USERNAME`   | `username`  | instead of a token                                 |
| `VECTOR_MILVUS_PASSWORD`   | `password`  | secret                                             |
| `VECTOR_MILVUS_DATABASE`   | `database`  | `default` when missing                             |
| `VECTOR_MILVUS_SSL`        | `ssl`       | TLS; from the address when missing                 |
| `VECTOR_MILVUS_TIMEOUT_MS` | `timeoutMs` | how long a call may take                           |
| `VECTOR_MILVUS_EAGER`      | `eager`     | opens at bootstrap; on its first call when missing |

A store named other than `main` reads `VECTOR_MILVUS_<NAME>_*`. The client reads no environment
variable, so there are no aliases. `.native(...)` takes the rest of the client's options (TLS
files, the gRPC channel, retries, its timeout, logging); the options win.

A collection has the fields `id` (VarChar), `embedding` and `metadata` (JSON), an HNSW index of
its metric, and is loaded when it is created; reads and queries run with strong consistency.
Reads and deletes by id pass the ids as a template value of `id in {ids}` (Milvus 2.5 or later),
never in the text of the expression, so any id is safe.

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_MILVUS_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { milvus } from
'@leyyo/vector-milvus'` changes it to `import { milvus } from '@leyyo/vector-milvus/sdk'`.

<!-- lists:start -->

## Environment variables

| Key                        | Type                 | Default    | Secret | Aliases |
| -------------------------- | -------------------- | ---------- | ------ | ------- |
| `VECTOR_MILVUS_ADDRESS`    | text                 | (required) |        |         |
| `VECTOR_MILVUS_TOKEN`      | text \| undefined    | (optional) | secret |         |
| `VECTOR_MILVUS_USERNAME`   | text \| undefined    | (optional) |        |         |
| `VECTOR_MILVUS_PASSWORD`   | text \| undefined    | (optional) | secret |         |
| `VECTOR_MILVUS_DATABASE`   | text \| undefined    | (optional) |        |         |
| `VECTOR_MILVUS_SSL`        | boolean \| undefined | (optional) |        |         |
| `VECTOR_MILVUS_TIMEOUT_MS` | integer \| undefined | (optional) |        |         |
| `VECTOR_MILVUS_EAGER`      | boolean \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
