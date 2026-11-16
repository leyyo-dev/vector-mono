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
import { VECTOR_PINECONE_CONFIG, VectorPinecone } from '@leyyo/vector-pinecone';

VectorPinecone.configure(VECTOR_PINECONE_CONFIG); // reads VECTOR_PINECONE_*
VectorPinecone.create('docs')
  .configure({ apiKey, cloud: 'gcp', region: 'europe-west4' })
  .native({ maxRetries: 5 })
  .attach();
```

| Key                                   | Field               | Notes                                            |
| ------------------------------------- | ------------------- | ------------------------------------------------ |
| `VECTOR_PINECONE_API_KEY`             | `apiKey`            | required, secret; `PINECONE_API_KEY` is no alias |
| `VECTOR_PINECONE_CONTROLLER_HOST_URL` | `controllerHostUrl` | alias `PINECONE_CONTROLLER_HOST`                 |
| `VECTOR_PINECONE_CLOUD`               | `cloud`             | of new managed indexes; `aws`                    |
| `VECTOR_PINECONE_REGION`              | `region`            | of new managed indexes; `us-east-1`              |
| `VECTOR_PINECONE_ENVIRONMENT`         | `environment`       | a BYOC environment of new indexes                |
| `VECTOR_PINECONE_TIMEOUT_MS`          | `timeoutMs`         | how long a call may take                         |

A store named other than `main` reads `VECTOR_PINECONE_<NAME>_*`. `.native(...)` takes the rest of
the client's options (headers, retries, a fetch of its own); the API key and the control plane of
the options win. Every request carries the abort signal of its call (a given fetch is wrapped), so
a call that runs out of `timeoutMs` cancels its request too.

A collection is a Pinecone index (`my_docs` is `my-docs`), created managed on AWS `us-east-1`
unless `cloud`, `region` or `environment` say otherwise, and waited for until it is ready.
Pinecone is eventually consistent: a written record may take a moment to show.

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

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
