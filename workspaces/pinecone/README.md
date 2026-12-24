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
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/vector-pinecone

The Pinecone driver of `@leyyo/vector`, on `@pinecone-database/pinecone`. Applications import the
client from its `/sdk` entry (`import { pinecone } from '@leyyo/vector-pinecone/sdk'`) and never
install it themselves; the main entry exports no library, so importing the driver loads none.

```ts
import { VECTOR_PINECONE_CONFIG, VectorPinecone } from '@leyyo/vector-pinecone';

VectorPinecone.configure(VECTOR_PINECONE_CONFIG); // reads VECTOR_PINECONE_*
VectorPinecone.create('docs')
  .configure({ apiKey, cloud: 'gcp', region: 'europe-west4' })
  .native({ maxRetries: 5 })
  .attach();
```

| Key                                   | Field               | Notes                                              |
| ------------------------------------- | ------------------- | -------------------------------------------------- |
| `VECTOR_PINECONE_API_KEY`             | `apiKey`            | required, secret; `PINECONE_API_KEY` is no alias   |
| `VECTOR_PINECONE_CONTROLLER_HOST_URL` | `controllerHostUrl` | alias `PINECONE_CONTROLLER_HOST`                   |
| `VECTOR_PINECONE_CLOUD`               | `cloud`             | of new managed indexes; `aws`                      |
| `VECTOR_PINECONE_REGION`              | `region`            | of new managed indexes; `us-east-1`                |
| `VECTOR_PINECONE_ENVIRONMENT`         | `environment`       | a BYOC environment of new indexes                  |
| `VECTOR_PINECONE_TIMEOUT_MS`          | `timeoutMs`         | how long a call may take                           |
| `VECTOR_PINECONE_EAGER`               | `eager`             | opens at bootstrap; on its first call when missing |

A store named other than `main` reads `VECTOR_PINECONE_<NAME>_*`. `.native(...)` takes the rest of
the client's options (headers, retries, a fetch of its own); the API key and the control plane of
the options win. Every request carries the abort signal of its call (a given fetch is wrapped), so
a call that runs out of `timeoutMs` cancels its request too.

A collection is a Pinecone index (`my_docs` is `my-docs`), created managed on AWS `us-east-1`
unless `cloud`, `region` or `environment` say otherwise, and waited for until it is ready.
Pinecone is eventually consistent: a written record may take a moment to show.

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_PINECONE_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { pinecone } from
'@leyyo/vector-pinecone'` changes it to `import { pinecone } from '@leyyo/vector-pinecone/sdk'`.

<!-- lists:start -->

## Environment variables

| Key                                   | Type                 | Default    | Secret | Aliases                    |
| ------------------------------------- | -------------------- | ---------- | ------ | -------------------------- |
| `VECTOR_PINECONE_API_KEY`             | text                 | (required) | secret |                            |
| `VECTOR_PINECONE_CONTROLLER_HOST_URL` | text \| undefined    | (optional) |        | `PINECONE_CONTROLLER_HOST` |
| `VECTOR_PINECONE_CLOUD`               | text \| undefined    | (optional) |        |                            |
| `VECTOR_PINECONE_REGION`              | text \| undefined    | (optional) |        |                            |
| `VECTOR_PINECONE_ENVIRONMENT`         | text \| undefined    | (optional) |        |                            |
| `VECTOR_PINECONE_TIMEOUT_MS`          | integer \| undefined | (optional) |        |                            |
| `VECTOR_PINECONE_EAGER`               | boolean \| undefined | (optional) |        |                            |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                               | Message                                           |
| ---------------------------------- | ------------------------------------------------- |
| `leyyo.vector.pinecone.not-loaded` | The Pinecone library is loaded when a store opens |

## Literals

The package defines no literals.

<!-- lists:end -->
