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
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental — 0.x, no stability promise yet.

# @leyyo/vector-lance

The LanceDB driver of `@leyyo/vector`, in the process, on `@lancedb/lancedb`. Applications import
LanceDB and Arrow from its `/sdk` entry (`import { lancedb, arrow } from '@leyyo/vector-lance/sdk'`)
and never install them themselves; the main entry exports no library, so importing the driver loads
none.

```ts
import { VECTOR_LANCE_CONFIG, VectorLance } from '@leyyo/vector-lance';

VectorLance.configure(VECTOR_LANCE_CONFIG); // reads VECTOR_LANCE_*
VectorLance.create('docs')
  .configure({ uri: './data/vectors' }) // or memory://, s3://, db:// for LanceDB Cloud
  .native({ storageOptions: { region: 'eu-west-1' } }) // other options of LanceDB's connect
  .attach();
```

| Key                          | Option         | Meaning                                            |
| ---------------------------- | -------------- | -------------------------------------------------- |
| `VECTOR_LANCE_URI`           | `uri`          | where the database is; required                    |
| `VECTOR_LANCE_API_KEY`       | `apiKey`       | the API key of LanceDB Cloud (a secret)            |
| `VECTOR_LANCE_REGION`        | `region`       | the region of LanceDB Cloud                        |
| `VECTOR_LANCE_HOST_OVERRIDE` | `hostOverride` | another address of LanceDB Cloud                   |
| `VECTOR_LANCE_TIMEOUT_MS`    | `timeoutMs`    | how long a call may take                           |
| `VECTOR_LANCE_EAGER`         | `eager`        | opens at bootstrap; on its first call when missing |

The config is read only when a store uses it. A store named other than `main` reads
`VECTOR_LANCE_<NAME>_*`. `.native(...)` takes the other options of `connect` (storage options, the
read consistency interval, the session, the client config); the options above win over it.

A collection is a table with `id`, `vector`, `metadata` (JSON) and a column per declared field,
which filters use.

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_LANCE_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { lancedb, arrow } from
'@leyyo/vector-lance'` changes it to `import { lancedb, arrow } from '@leyyo/vector-lance/sdk'`.

<!-- lists:start -->

## Environment variables

| Key                          | Type                 | Default    | Secret | Aliases |
| ---------------------------- | -------------------- | ---------- | ------ | ------- |
| `VECTOR_LANCE_URI`           | text                 | (required) |        |         |
| `VECTOR_LANCE_API_KEY`       | text \| undefined    | (optional) | secret |         |
| `VECTOR_LANCE_REGION`        | text \| undefined    | (optional) |        |         |
| `VECTOR_LANCE_HOST_OVERRIDE` | text \| undefined    | (optional) |        |         |
| `VECTOR_LANCE_TIMEOUT_MS`    | integer \| undefined | (optional) |        |         |
| `VECTOR_LANCE_EAGER`         | boolean \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
