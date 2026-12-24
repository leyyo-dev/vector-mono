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
 ░███████ ░████████ ░██░████░███████ ░█████████████  ░██████
░██    ░██░██    ░██░███   ░██    ░██░██   ░██   ░██      ░██
░██       ░██    ░██░██    ░██    ░██░██   ░██   ░██ ░███████
░██    ░██░██    ░██░██    ░██    ░██░██   ░██   ░██░██   ░██
 ░███████ ░██    ░██░██     ░███████ ░██   ░██   ░██ ░█████░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 chroma
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/vector-chroma

The Chroma driver of `@leyyo/vector`, on `chromadb`. Applications import the client from its `/sdk`
entry (`import { chroma } from '@leyyo/vector-chroma/sdk'`) and never install it themselves; the
main entry exports no library, so importing the driver loads none.

```ts
import { VECTOR_CHROMA_CONFIG, VectorChroma } from '@leyyo/vector-chroma';

VectorChroma.configure(VECTOR_CHROMA_CONFIG); // reads VECTOR_CHROMA_*
VectorChroma.create('docs')
  .configure({ host: 'localhost', port: 8000 })
  .native({ headers: { 'X-Team': 'search' } })
  .attach();
```

| Key                             | Field             | Notes                                                    |
| ------------------------------- | ----------------- | -------------------------------------------------------- |
| `VECTOR_CHROMA_HOST`            | `host`            | required                                                 |
| `VECTOR_CHROMA_PORT`            | `port`            | 8000 when missing                                        |
| `VECTOR_CHROMA_SSL`             | `ssl`             | HTTPS; on off loopback when missing, else off            |
| `VECTOR_CHROMA_TENANT`          | `tenant`          | alias `CHROMA_TENANT`                                    |
| `VECTOR_CHROMA_DATABASE`        | `database`        | alias `CHROMA_DATABASE`                                  |
| `VECTOR_CHROMA_API_KEY`         | `apiKey`          | secret, sent as `x-chroma-token`; no alias               |
| `VECTOR_CHROMA_TIMEOUT_MS`      | `timeoutMs`       | how long a call may take                                 |
| `VECTOR_CHROMA_EAGER`           | `eager`           | opens at bootstrap; on its first call when missing       |
| `VECTOR_CHROMA_INSECURE_REASON` | `insecure.reason` | the exception from the transport policy, with its reason |

**Behaviour change (2026-12-02, common-1660):** the connection goes through the transport policy of
`@leyyo/core` (`transportPolicy`) in every environment. Before, `ssl` was off unless set, so a
server off loopback got the token in plain text.

- Without `ssl` (`VECTOR_CHROMA_SSL`) a host off loopback now gets `ssl: true`, and a server without
  TLS fails the connect. `ssl: false` off loopback is refused at attach (or when the config is read,
  at start) with `leyyo.core.transport.refused` (vector-t237). On loopback (`localhost`,
  `127.0.0.1`, `::1`) nothing changes.
- Fix: turn TLS on at the server. Only when something else protects the path (a service mesh doing
  mTLS, a legacy server on a closed network), give the store an exception with its reason,
  `.configure({ ..., insecure: { reason: 'mTLS by the mesh' } })` or `VECTOR_CHROMA_INSECURE_REASON`
  (vector-t238), or trust the whole network once with `TRANSPORT_TRUSTED_HOSTS`. The reason is
  required in `staging` and `production`; every exception is warned about once and listed in the
  health output (`transport-exceptions`).

A store named other than `main` reads `VECTOR_CHROMA_<NAME>_*`. `.native(...)` takes the rest of
the client's options (headers, fetch options); the options win.

A call that runs out of `timeoutMs` fails with `VectorTimeoutError`, but its request is not
cancelled: the Chroma client takes neither an abort signal nor a fetch of its own per request
(`fetchOptions` is fixed when the client is made), so the request runs on until Chroma answers.

A collection is a Chroma collection without an embedding function. An upsert replaces a known
record with its vector and metadata. Chroma merges the metadata of a known record, and the Chroma
client (chromadb 3.5) drops a `null` value before it sends it, so no call can remove a single key.
The driver therefore reads the stored metadata first:

- A known record that loses metadata keys is deleted, then written again by the upsert with its
  own metadata. Between the two calls a failure loses these records (the call fails; an upsert
  again writes them).
- Every other record (a new one, or one that keeps every stored key) is written by the one upsert,
  all of them or none, so a failed write never loses the stored record (vector-t97, vector-t226).

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_CHROMA_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { chroma } from
'@leyyo/vector-chroma'` changes it to `import { chroma } from '@leyyo/vector-chroma/sdk'`.

<!-- lists:start -->

## Environment variables

| Key                             | Type                 | Default    | Secret | Aliases           |
| ------------------------------- | -------------------- | ---------- | ------ | ----------------- |
| `VECTOR_CHROMA_HOST`            | text                 | (required) |        |                   |
| `VECTOR_CHROMA_PORT`            | integer \| undefined | (optional) |        |                   |
| `VECTOR_CHROMA_SSL`             | boolean \| undefined | (optional) |        |                   |
| `VECTOR_CHROMA_TENANT`          | text \| undefined    | (optional) |        | `CHROMA_TENANT`   |
| `VECTOR_CHROMA_DATABASE`        | text \| undefined    | (optional) |        | `CHROMA_DATABASE` |
| `VECTOR_CHROMA_API_KEY`         | text \| undefined    | (optional) | secret |                   |
| `VECTOR_CHROMA_TIMEOUT_MS`      | integer \| undefined | (optional) |        |                   |
| `VECTOR_CHROMA_EAGER`           | boolean \| undefined | (optional) |        |                   |
| `VECTOR_CHROMA_INSECURE_REASON` | text \| undefined    | (optional) |        |                   |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                             | Message                                         |
| -------------------------------- | ----------------------------------------------- |
| `leyyo.vector.chroma.not-loaded` | The Chroma library is loaded when a store opens |

## Literals

The package defines no literals.

<!-- lists:end -->
