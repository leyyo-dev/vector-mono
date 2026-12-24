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

                                             ░██           ░██
                                                           ░██
░██    ░██    ░██ ░███████ ░██████ ░██    ░██░██ ░██████░████████░███████
░██    ░██    ░██░██    ░██     ░██░██    ░██░██      ░██  ░██  ░██    ░██
 ░██  ░████  ░██ ░█████████░███████ ░██  ░██ ░██ ░███████  ░██  ░█████████
  ░██░██ ░██░██  ░██      ░██   ░██  ░██░██  ░██░██   ░██  ░██  ░██
   ░███   ░███    ░███████ ░█████░██  ░███   ░██ ░█████░██  ░████░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 weaviate
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/vector-weaviate

The Weaviate driver of `@leyyo/vector`, on `weaviate-client`. Applications import the client from
its `/sdk` entry (`import { weaviate } from '@leyyo/vector-weaviate/sdk'`) and never install it
themselves; the main entry exports no library, so importing the driver loads none.

```ts
import { VECTOR_WEAVIATE_CONFIG, VectorWeaviate } from '@leyyo/vector-weaviate';

VectorWeaviate.configure(VECTOR_WEAVIATE_CONFIG); // reads VECTOR_WEAVIATE_*
VectorWeaviate.create('docs')
  .configure({ httpHost: 'localhost', httpPort: 8080, grpcPort: 50051, apiKey })
  .native({ headers: { 'X-OpenAI-Api-Key': openAiKey } })
  .attach();
```

| Key                               | Field             | Notes                                                    |
| --------------------------------- | ----------------- | -------------------------------------------------------- |
| `VECTOR_WEAVIATE_HTTP_HOST`       | `httpHost`        | required                                                 |
| `VECTOR_WEAVIATE_HTTP_PORT`       | `httpPort`        | 8080 when missing                                        |
| `VECTOR_WEAVIATE_HTTP_PATH`       | `httpPath`        | a path in front of the REST API                          |
| `VECTOR_WEAVIATE_HTTP_SECURE`     | `httpSecure`      | on off loopback, off on loopback when missing            |
| `VECTOR_WEAVIATE_GRPC_HOST`       | `grpcHost`        | the HTTP host when missing                               |
| `VECTOR_WEAVIATE_GRPC_PORT`       | `grpcPort`        | 50051 when missing                                       |
| `VECTOR_WEAVIATE_GRPC_SECURE`     | `grpcSecure`      | `httpSecure` when missing, else as `httpSecure`          |
| `VECTOR_WEAVIATE_API_KEY`         | `apiKey`          | secret; missing for anonymous access                     |
| `VECTOR_WEAVIATE_TIMEOUT_MS`      | `timeoutMs`       | how long a call may take                                 |
| `VECTOR_WEAVIATE_EAGER`           | `eager`           | opens at bootstrap; on its first call when missing       |
| `VECTOR_WEAVIATE_INSECURE_REASON` | `insecure.reason` | the exception from the transport policy, with its reason |

**Behaviour change (2026-12-02, common-1660):** the connection goes through the transport policy of
`@leyyo/core` (`transportPolicy`) in every environment. Before, `httpSecure` was `false` when
missing and `grpcSecure` followed it.

- Without `httpSecure` and `grpcSecure` a host off loopback now gets TLS on both APIs (on loopback
  both stay off), and a server without TLS fails the connect. `httpSecure: false` or
  `grpcSecure: false` off loopback is refused at attach (or when the config is read, at start) with
  `leyyo.core.transport.refused` (vector-t241). On loopback (`localhost`, `127.0.0.1`, `::1`)
  nothing changes.
- Fix: turn TLS on at the server. Only when something else protects the path (a service mesh doing
  mTLS, a legacy server on a closed network), give the store an exception with its reason,
  `.configure({ ..., insecure: { reason: 'mTLS by the mesh' } })` or
  `VECTOR_WEAVIATE_INSECURE_REASON` (vector-t242), or trust the whole network once with
  `TRANSPORT_TRUSTED_HOSTS`. The reason is required in `staging` and `production`; every exception
  is warned about once and listed in the health output (`transport-exceptions`).

A store named other than `main` reads `VECTOR_WEAVIATE_<NAME>_*`. The client reads no environment
variable, so there are no aliases. `.native(...)` takes the rest of the options of
`connectToCustom` (other credentials, headers, proxies, its timeouts); the addresses and the API
key of the options win.

A collection is a Weaviate collection with a self-provided vector; its name starts with a capital
letter there (`articles` is `Articles`). An id that is not a UUID becomes a UUID v5 of it, kept in
the property `_leyyoId`.

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_WEAVIATE_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { weaviate } from
'@leyyo/vector-weaviate'` changes it to `import { weaviate } from '@leyyo/vector-weaviate/sdk'`.

<!-- lists:start -->

## Environment variables

| Key                               | Type                 | Default    | Secret | Aliases |
| --------------------------------- | -------------------- | ---------- | ------ | ------- |
| `VECTOR_WEAVIATE_HTTP_HOST`       | text                 | (required) |        |         |
| `VECTOR_WEAVIATE_HTTP_PORT`       | integer \| undefined | (optional) |        |         |
| `VECTOR_WEAVIATE_HTTP_PATH`       | text \| undefined    | (optional) |        |         |
| `VECTOR_WEAVIATE_HTTP_SECURE`     | boolean \| undefined | (optional) |        |         |
| `VECTOR_WEAVIATE_GRPC_HOST`       | text \| undefined    | (optional) |        |         |
| `VECTOR_WEAVIATE_GRPC_PORT`       | integer \| undefined | (optional) |        |         |
| `VECTOR_WEAVIATE_GRPC_SECURE`     | boolean \| undefined | (optional) |        |         |
| `VECTOR_WEAVIATE_API_KEY`         | text \| undefined    | (optional) | secret |         |
| `VECTOR_WEAVIATE_TIMEOUT_MS`      | integer \| undefined | (optional) |        |         |
| `VECTOR_WEAVIATE_EAGER`           | boolean \| undefined | (optional) |        |         |
| `VECTOR_WEAVIATE_INSECURE_REASON` | text \| undefined    | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                               | Message                                           |
| ---------------------------------- | ------------------------------------------------- |
| `leyyo.vector.weaviate.not-loaded` | The Weaviate library is loaded when a store opens |

## Literals

The package defines no literals.

<!-- lists:end -->
