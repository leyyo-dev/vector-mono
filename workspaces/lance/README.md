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

Stability: experimental, no stability promise yet.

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

| Key                            | Option            | Meaning                                                  |
| ------------------------------ | ----------------- | -------------------------------------------------------- |
| `VECTOR_LANCE_URI`             | `uri`             | where the database is; required                          |
| `VECTOR_LANCE_API_KEY`         | `apiKey`          | the API key of LanceDB Cloud (a secret)                  |
| `VECTOR_LANCE_REGION`          | `region`          | the region of LanceDB Cloud                              |
| `VECTOR_LANCE_HOST_OVERRIDE`   | `hostOverride`    | another address of LanceDB Cloud                         |
| `VECTOR_LANCE_TIMEOUT_MS`      | `timeoutMs`       | how long a call may take                                 |
| `VECTOR_LANCE_EAGER`           | `eager`           | opens at bootstrap; on its first call when missing       |
| `VECTOR_LANCE_INSECURE_REASON` | `insecure.reason` | the exception from the transport policy, with its reason |

**Behaviour change (2026-12-02, common-1660):** the connection goes through the transport policy of
`@leyyo/core` (`transportPolicy`) in every environment. Before, a `hostOverride` of `http://` was
taken as it was, with the API key in plain text. Local folders and object stores (`s3://`, `gs://`,
`az://`) are not affected.

- For a LanceDB Cloud database (`db://`), an `http://` `hostOverride` off loopback, or
  `.native({ clientConfig: { tlsConfig: { assertHostname: false } } })`, is refused at attach (or
  when the config is read, at start) with `leyyo.core.transport.refused` (vector-t243). On loopback
  (`localhost`, `127.0.0.1`, `::1`) nothing changes.
- Fix: use an `https://` `hostOverride`; a private CA goes to `tlsConfig.sslCaCert`. Only when
  something else protects the path (a service mesh doing mTLS, a legacy server on a closed network),
  give the store an exception with its reason,
  `.configure({ ..., insecure: { reason: 'mTLS by the mesh' } })` or `VECTOR_LANCE_INSECURE_REASON`
  (vector-t244), or trust the whole network once with `TRANSPORT_TRUSTED_HOSTS`. The reason is
  required in `staging` and `production`; every exception is warned about once and listed in the
  health output (`transport-exceptions`).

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

| Key                            | Type                 | Default    | Secret | Aliases |
| ------------------------------ | -------------------- | ---------- | ------ | ------- |
| `VECTOR_LANCE_URI`             | text                 | (required) |        |         |
| `VECTOR_LANCE_API_KEY`         | text \| undefined    | (optional) | secret |         |
| `VECTOR_LANCE_REGION`          | text \| undefined    | (optional) |        |         |
| `VECTOR_LANCE_HOST_OVERRIDE`   | text \| undefined    | (optional) |        |         |
| `VECTOR_LANCE_TIMEOUT_MS`      | integer \| undefined | (optional) |        |         |
| `VECTOR_LANCE_EAGER`           | boolean \| undefined | (optional) |        |         |
| `VECTOR_LANCE_INSECURE_REASON` | text \| undefined    | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                            | Message                                          |
| ------------------------------- | ------------------------------------------------ |
| `leyyo.vector.lance.not-loaded` | The LanceDB library is loaded when a store opens |

## Literals

The package defines no literals.

<!-- lists:end -->
