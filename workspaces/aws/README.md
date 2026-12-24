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

 ░██████ ░██    ░██    ░██ ░███████
      ░██░██    ░██    ░██░██
 ░███████ ░██  ░████  ░██  ░███████
░██   ░██  ░██░██ ░██░██         ░██
 ░█████░██  ░███   ░███    ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 aws
🟩 s3-vectors
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/vector-aws

The Amazon S3 Vectors driver of `@leyyo/vector`, on `@aws-sdk/client-s3vectors`. Applications import
the client from its `/sdk` entry (`import { s3vectors } from '@leyyo/vector-aws/sdk'`) and never
install it themselves; the main entry exports no library, so importing the driver loads none.

```ts
import { VECTOR_AWS_CONFIG, VectorAws } from '@leyyo/vector-aws';

VectorAws.configure(VECTOR_AWS_CONFIG); // reads VECTOR_AWS_*
VectorAws.create('docs')
  .configure({ bucket: 'my-vectors', region: 'eu-central-1' })
  .native({ maxAttempts: 5 })
  .attach();
```

| Key                     | Field       | Notes                                                    |
| ----------------------- | ----------- | -------------------------------------------------------- |
| `VECTOR_AWS_BUCKET`     | `bucket`    | required; the vector bucket must exist                   |
| `VECTOR_AWS_REGION`     | `region`    | alias `AWS_REGION`; the SDK's own when missing           |
| `VECTOR_AWS_ENDPOINT`   | `endpoint`  | aliases `AWS_ENDPOINT_URL_S3VECTORS`, `AWS_ENDPOINT_URL` |
| `VECTOR_AWS_TIMEOUT_MS` | `timeoutMs` | how long a call may take                                 |
| `VECTOR_AWS_EAGER`      | `eager`     | opens at bootstrap; on its first call when missing       |

A store named other than `main` reads `VECTOR_AWS_<NAME>_*`. The credentials are those of
`@leyyo/cloud-aws`: `VECTOR_AWS_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` and `_SESSION_TOKEN`, a
`_PROFILE`, a `_ROLE_ARN` (with `_ROLE_SESSION_NAME`, `_EXTERNAL_ID`) or a
`_WEB_IDENTITY_TOKEN_FILE`; without them the AWS SDK's default chain, or a provider of
`.native({ credentials })`. `.native(...)` takes every option of the `S3VectorsClient`, and the
region, the endpoint and the credentials of the options win. Every request carries the
abort signal of its call, so a call that runs out of `timeoutMs` cancels its request too.

A collection is a vector index of the bucket (`my_docs` is `my-docs`); every metadata field is
filterable. S3 Vectors has no dot product: collections are `cosine` or `euclidean`.

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_AWS_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { s3vectors } from
'@leyyo/vector-aws'` changes it to `import { s3vectors } from '@leyyo/vector-aws/sdk'`.

<!-- lists:start -->

## Environment variables

| Key                                  | Type                 | Default    | Secret | Aliases                                          |
| ------------------------------------ | -------------------- | ---------- | ------ | ------------------------------------------------ |
| `VECTOR_AWS_REGION`                  | text \| undefined    | (optional) |        | `AWS_REGION`                                     |
| `VECTOR_AWS_ACCESS_KEY_ID`           | text \| undefined    | (optional) | secret |                                                  |
| `VECTOR_AWS_SECRET_ACCESS_KEY`       | text \| undefined    | (optional) | secret |                                                  |
| `VECTOR_AWS_SESSION_TOKEN`           | text \| undefined    | (optional) | secret |                                                  |
| `VECTOR_AWS_PROFILE`                 | text \| undefined    | (optional) |        |                                                  |
| `VECTOR_AWS_ROLE_ARN`                | text \| undefined    | (optional) |        |                                                  |
| `VECTOR_AWS_ROLE_SESSION_NAME`       | text \| undefined    | (optional) |        |                                                  |
| `VECTOR_AWS_EXTERNAL_ID`             | text \| undefined    | (optional) |        |                                                  |
| `VECTOR_AWS_WEB_IDENTITY_TOKEN_FILE` | text \| undefined    | (optional) |        |                                                  |
| `VECTOR_AWS_BUCKET`                  | text                 | (required) |        |                                                  |
| `VECTOR_AWS_ENDPOINT`                | text \| undefined    | (optional) |        | `AWS_ENDPOINT_URL_S3VECTORS`, `AWS_ENDPOINT_URL` |
| `VECTOR_AWS_TIMEOUT_MS`              | integer \| undefined | (optional) |        |                                                  |
| `VECTOR_AWS_EAGER`                   | boolean \| undefined | (optional) |        |                                                  |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                          | Message                                             |
| ----------------------------- | --------------------------------------------------- |
| `leyyo.vector.aws.not-loaded` | The S3 Vectors library is loaded when a store opens |

## Literals

The package defines no literals.

<!-- lists:end -->
