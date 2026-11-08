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
import { VECTOR_LANCE_CONFIG, VectorLance } from '@leyyo/vector-lance';

VectorLance.create().configure(VECTOR_LANCE_CONFIG).attach(); // reads VECTOR_LANCE_*
VectorLance.create('docs')
  .configure({ uri: './data/vectors' }) // or memory://, s3://, db:// for LanceDB Cloud
  .native({ storageOptions: { region: 'eu-west-1' } }) // other options of LanceDB's connect
  .attach();
```

| Key                          | Option         | Meaning                                 |
| ---------------------------- | -------------- | --------------------------------------- |
| `VECTOR_LANCE_URI`           | `uri`          | where the database is; required         |
| `VECTOR_LANCE_API_KEY`       | `apiKey`       | the API key of LanceDB Cloud (a secret) |
| `VECTOR_LANCE_REGION`        | `region`       | the region of LanceDB Cloud             |
| `VECTOR_LANCE_HOST_OVERRIDE` | `hostOverride` | another address of LanceDB Cloud        |
| `VECTOR_LANCE_TIMEOUT_MS`    | `timeoutMs`    | how long a call may take                |

The config is read only when a store uses it. A store named other than `main` reads
`VECTOR_LANCE_<NAME>_*`. `.native(...)` takes the other options of `connect` (storage options, the
read consistency interval, the session, the client config); the options above win over it.

A collection is a table with `id`, `vector`, `metadata` (JSON) and a column per declared field,
which filters use.

<!-- lists:start -->

## Environment variables

| Key                          | Type                 | Default    | Secret | Aliases |
| ---------------------------- | -------------------- | ---------- | ------ | ------- |
| `VECTOR_LANCE_URI`           | text                 | (required) |        |         |
| `VECTOR_LANCE_API_KEY`       | text \| undefined    | (optional) | secret |         |
| `VECTOR_LANCE_REGION`        | text \| undefined    | (optional) |        |         |
| `VECTOR_LANCE_HOST_OVERRIDE` | text \| undefined    | (optional) |        |         |
| `VECTOR_LANCE_TIMEOUT_MS`    | integer \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
