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

                 ░██                             ░██
                 ░██                             ░██
 ░████████ ░████████░██░████░██████  ░████████░████████
░██    ░██░██    ░██░███         ░██ ░██    ░██  ░██
░██    ░██░██    ░██░██     ░███████ ░██    ░██  ░██
░██   ░███░██   ░███░██    ░██   ░██ ░██    ░██  ░██
 ░█████░██ ░█████░██░██     ░█████░██░██    ░██   ░████
       ░██
       ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 qdrant
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/vector-qdrant

The Qdrant driver of `@leyyo/vector`, on `@qdrant/js-client-rest`. Applications import the client
from its `/sdk` entry (`import { qdrant } from '@leyyo/vector-qdrant/sdk'`) and never install it
themselves; the main entry exports no library, so importing the driver loads none.

```ts
import { VECTOR_QDRANT_CONFIG, VectorQdrant } from '@leyyo/vector-qdrant';

VectorQdrant.configure(VECTOR_QDRANT_CONFIG); // reads VECTOR_QDRANT_*
VectorQdrant.create('docs')
  .configure({ url: 'http://localhost:6333', apiKey, timeoutMs: 5_000 })
  .native({ timeout: 10_000 })
  .attach();
```

| Key                             | Field             | Notes                                                    |
| ------------------------------- | ----------------- | -------------------------------------------------------- |
| `VECTOR_QDRANT_URL`             | `url`             | required; a path is the prefix of the API                |
| `VECTOR_QDRANT_API_KEY`         | `apiKey`          | secret; missing without authentication                   |
| `VECTOR_QDRANT_TIMEOUT_MS`      | `timeoutMs`       | how long a call may take                                 |
| `VECTOR_QDRANT_EAGER`           | `eager`           | opens at bootstrap; on its first call when missing       |
| `VECTOR_QDRANT_INSECURE_REASON` | `insecure.reason` | the exception from the transport policy, with its reason |

**Behaviour change (2026-12-02, common-1660):** the connection goes through the transport policy of
`@leyyo/core` (`transportPolicy`) in every environment. Before, an `http://` url off loopback was
taken as it was, with the API key in plain text.

- An `http://` url off loopback is refused at attach (or when the config is read, at start) with
  `leyyo.core.transport.refused` (vector-t235). On loopback (`localhost`, `127.0.0.1`, `::1`)
  nothing changes.
- Fix: use an `https://` url. Only when something else protects the path (a service mesh doing mTLS,
  a legacy server on a closed network), give the store an exception with its reason,
  `.configure({ ..., insecure: { reason: 'mTLS by the mesh' } })` or `VECTOR_QDRANT_INSECURE_REASON`
  (vector-t236), or trust the whole network once with `TRANSPORT_TRUSTED_HOSTS`. The reason is
  required in `staging` and `production`; every exception is warned about once and listed in the
  health output (`transport-exceptions`).

A store named other than `main` reads `VECTOR_QDRANT_<NAME>_*`. The client reads no environment
variable, so there are no aliases. `.native(...)` takes the rest of the client's options (its
request timeout, headers, connections); the url and the API key of the options win.

A collection is a Qdrant collection; the declared fields get payload indexes. An id that is not a
UUID becomes a UUID v5 of it (RFC 9562, SHA-1 in a fixed namespace of the driver, checked against
the RFC's test vector), kept in the payload. A `cosine` collection keeps its vectors at unit
length, so they come back normalized.

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_QDRANT_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { qdrant } from
'@leyyo/vector-qdrant'` changes it to `import { qdrant } from '@leyyo/vector-qdrant/sdk'`.

<!-- lists:start -->

## Environment variables

| Key                             | Type                 | Default    | Secret | Aliases |
| ------------------------------- | -------------------- | ---------- | ------ | ------- |
| `VECTOR_QDRANT_URL`             | text                 | (required) |        |         |
| `VECTOR_QDRANT_API_KEY`         | text \| undefined    | (optional) | secret |         |
| `VECTOR_QDRANT_TIMEOUT_MS`      | integer \| undefined | (optional) |        |         |
| `VECTOR_QDRANT_EAGER`           | boolean \| undefined | (optional) |        |         |
| `VECTOR_QDRANT_INSECURE_REASON` | text \| undefined    | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                             | Message                                         |
| -------------------------------- | ----------------------------------------------- |
| `leyyo.vector.qdrant.not-loaded` | The Qdrant library is loaded when a store opens |

## Literals

The package defines no literals.

<!-- lists:end -->
