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
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 embeddings
🟩 similarity-search
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/vector

The vector base of the Leyyo platform: named stores, collections, upserts and similarity queries
with filters, one set of errors, one form of distance, a memory store and the shared driver tests
(`@leyyo/vector/testing`). Drivers extend `VectorBase` and share `vectorDriverTool` (field names,
SQL names); the application attaches them and injects them with `@InjectVector`.

```ts
import { InjectVector, VectorMemory, type VectorBase } from '@leyyo/vector';

VectorMemory.named('docs').configure({});

class SearchService {
  @InjectVector('docs')
  accessor docs!: VectorBase;

  async similar(vector: number[]) {
    await this.docs.createCollection('articles', { dimension: 3, fields: { lang: 'string' } });
    return this.docs.query('articles', {
      vector,
      limit: 5,
      filter: [{ name: 'lang', op: 'eq', values: ['en'] }],
    });
  }
}
```

Every driver is `Vector{Driver}` and extends `VectorBase`; its setup takes one `.configure(...)`
(the options, or the config's token, class or an arrow returning it, read and checked at bootstrap),
an optional `.native(...)` with the library's own options, and `.attach()`. The name is `main`
without one; another name reads `VECTOR_{DRIVER}_{NAME}_*`. `timeoutMs` is an option of every driver
(`VECTOR_{DRIVER}_TIMEOUT_MS`; 5 minutes by default, `0` for no limit), and so is `eager`
(`VECTOR_{DRIVER}_EAGER`, see [When a store opens](#when-a-store-opens)), and `connectionScope`
(in code only, see [Connection scope](#connection-scope)). Each call gets an abort
signal of its own (`callSignal` of a driver, with `callTimeLeftMs`), aborted when the call runs out
of its time; a driver hands it to its library where that takes one, so the request ends too. The
drivers on another Leyyo package (PostgreSQL, SQLite, MongoDB, Couchbase, Redis) fall back to that
package's keys (secrets excepted); PostgreSQL, MongoDB, Couchbase and Redis also share an attached
connection with the same parameters (`dsr.5`), while SQLite always opens a connection of its own
(with extensions allowed, to load sqlite-vec); naming `connectionScope: 'process'` (the default) on one side only is no other
parameter, so that connection is still shared (vector-t203, vector-t223).

The memory implementation is `VectorMemory`, exported from `@leyyo/vector` and, like the memory
implementations of the other leyyo data sources, from `@leyyo/vector/testing`: it searches every record and is as strict as
the strictest store. Distances are lower-is-closer for every driver: `cosine` is
`1 - cosine similarity`, `euclidean` the L2 distance, `dot` the negative dot product.

## When a store opens

`VectorHost` reads and checks the config of every attached store at bootstrap, then opens only the
eager ones; the others stay closed until they are used.

| Store                                                                         | Opens                                                                  |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| eager: `.configure({ eager: true })`, `VECTOR_{DRIVER}_EAGER`, `VECTOR_EAGER` | at bootstrap                                                           |
| `VectorMemory`, unless `eager: false`                                         | at bootstrap                                                           |
| any other                                                                     | on its first call (an upsert, a query, a ping, a collection call, ...) |

```ts
VectorQdrant.configure({ url, eager: true }); // opens at bootstrap
VectorMemory.named('scratch').configure({ eager: false }); // opens on its first call
```

- A store may be attached later than that: inside a bootstrap or a ready hook of the application (a
  driver chosen by the config, loaded with `await import(...)`), or while the application runs.
  `VectorHost` takes it in as it is attached, nothing to declare: its first call opens it, it has
  its health check and closes at shutdown. During the start its config is checked and an eager one
  opened before the application runs, so a wrong key or an unreachable server still stops the start
  (the `ready` or `verify` hook `VectorHost.connectLate`); while the application runs such a failure
  is logged as an error and the call fails (vector-t251 … vector-t253). `@OnBootstrap({ before:
[VectorHost] })` is not needed for it (it works too). The module of `@leyyo/vector` (or a driver)
  must be imported before `lifecycle.start()`, as for every class with hooks: a host first loaded by
  an `import()` inside a hook never joins the start.
- A store that opens on its first call loads its driver's library then (the driver imports it with
  `await import(...)`), so a service whose store is never used never loads it (vector-t218). That first call
  pays the connect and the load, and a wrong secret or an unreachable server shows on it, not at
  start; a wrong config still stops the start. Concurrent first calls share one open.
- A required store whose first open fails gives that call the error of its open (the error class
  mapped from the library's error); it is not marked down, so its next call tries to open it again.
  An optional one (`.optional()`) is marked down, as when it fails at bootstrap: its calls fail at
  once with `VectorUnavailableError` and it is opened again in the background. After shutdown a
  call fails with `VectorUnavailableError` and opens nothing.
- `VECTOR_EAGER` (`VectorConfig`, `VECTOR_CONFIG`) wins over `VECTOR_{DRIVER}_EAGER` and `eager`
  of every store, the memory store's default included: `true` opens every store at bootstrap,
  `false` leaves every store for its first call. Turn it on where the cost of the first call or a
  late credential error matters more than a faster start.
- An optional store not yet open is healthy: its check `vector-<name>` answers `UP` with
  `{ connection: 'idle' }` and does not open it. A required one (the default) is opened by its
  check, so a server that is down reads `DOWN` before the first call (vector-t215).
- `.native` of a store that has not opened yet throws `leyyo.vector.not-open`: await
  `store.connect()` first, read it after a first call, or make the store eager. The memory store is
  eager by default, so its `native` reads right after the start.
- A driver says what it does with its store in `static direction`: `outbound` for every vector
  store, so nothing inbound may be mounted on one.
- `VECTOR_MIGRATE_ON_START` of `@leyyo/vector-migrate` opens the stores that have migrations at
  start (the lease and the history are their first calls); the others stay for their first call.
- A config reference the driver cannot read is a developer error with core's keys, the same in every
  area: `leyyo.core.config.no-config` when the setup is built (`.attach()`, or the start for a setup
  that is not attached) and the driver has no config, so it takes options only, or its config is not
  a `@Config` class (for a name other than `main`); `leyyo.core.config.wrong-config` when the
  options are read at start and the reference names another driver's config. Both carry `area`
  (`vector`) and `name` (the store) in their params; `wrong-config` adds `expected` and `actual`,
  the two config classes.

### Connection scope

`connectionScope` of the options (`VectorOptions`, a `VectorConnectionScope`) says how long the
client lives: `process` (the default) opens it once (at bootstrap when a store is eager, else on its
first call) and shares it with every call until shutdown, so `native` is one object for the process.
`request` is for runtimes that forbid reusing a socket across requests (Cloudflare Workers): one
client per request, so `native` belongs to the request that reads it and is never kept in a field or
across requests. `store.connectionScope` tells the scope, once the config is loaded for a store that
reads its config.

- It is given in code only (`.configure({ connectionScope })`): no driver config reads it, since it
  follows the runtime, not the deployment.
- Every driver runs `process` only today, `VectorMemory` included. `request` on one is the developer
  error `leyyo.vector.unsupported-scope`, never ignored: at `.attach()` for options in code, or at
  start when a driver turns the values of its config into options that ask for it (vector-t228). A driver that
  runs per request adds `request` to its `connectionScopes`.
- The scope does not change when a store opens: a `process` store is still left for its first call
  unless it is eager.
- A store of the `request` scope never opens at start, also on a driver that opens at start by
  default: `eager: true` in its options, or `VECTOR_{DRIVER}_EAGER` in its driver's config, is the
  developer error `leyyo.vector.eager-request`, at `.attach()` for options in code or at start for a
  config, and `VECTOR_EAGER=true` fails the start with it too while such a store is attached (vector-t229).

## Markers

A marker is a small keyed text the driver keeps beside the collections (`leyyo_vector_markers`),
for leases and locks across processes; `@leyyo/vector-migrate` keeps its lease and its history in
two of them. It is not a record: it has no vector and no collection (decided 2026-11-20: "record"
is the vector row here, so the other areas' `getRecord` is `getMarker` in this one).

```ts
if (embeddings.hasMarkers) {
  const taken = await embeddings.setMarkerIf('lease:re-embed', undefined, `${pod}|${until}`);
}
```

- `setMarkerIf(key, expected, next)` writes only while the marker holds `expected` (`undefined`:
  while it is missing), atomically; `next` `undefined` removes it. A write that lost to another is
  `false`, as a value that differs is.
- PostgreSQL, SQLite, MongoDB, Couchbase and Redis write them atomically in their own way (a
  matched count, a duplicate key, a CAS, one script); the stores in the process (memory, Faiss)
  keep them in the connection's memory.
- Pinecone, Qdrant, Milvus, Weaviate, Chroma, LanceDB and S3 Vectors have no conditional write:
  `hasMarkers` is `false` and the markers are refused (`leyyo.vector.no-compare-and-set`).
- Keys are letters, digits and `:._-`, at most 200 characters (`leyyo.vector.invalid-marker-key`).
- The shared suite checks them (`[n.8] markers`, skipped on a store without).

## Hooks

The application attaches hooks that are told when a connection opens and closes (`docs/hooks.md`
of leyyo/common-mono):

```ts
vectors.hook({ opened: (e) => registry.add(e), closed: (e) => registry.remove(e) }); // a VectorHook
vectors.hook(httpHookTransport(client), { digestKey: { id: 'k1', secret } }); // or a transport
```

- `opened` (channel `vector.opened`), after a connection opened: `area` (`vector`), `tech`, `name`,
  the driver class, how `.configure(...)` was given (and the config's FQN, prefix and key sources),
  the resolved options in `fields`, `omitted`, `hasNative` and `openedAt`. A `@Secret()` field of
  the driver's config goes out as an HMAC-SHA256 digest with the `digestKey`, never in clear;
  without a key it is left out and named in `omitted`, as objects only code gives are (vector-t176, vector-t177). A connection that shares another repo's connection (`dsr.5.5`) says so in `sharedWith`
  (that pool's area and name).
- `closed` (channel `vector.closed`), after it closed: `area`, `tech`, `name`, `closedAt` and
  `openMs`.
- Hooks run after the work, never awaited by it; a failing hook is logged and dropped (common-t678, test-t32). Nothing is
  built while no hook is attached. Only the application attaches (`attachGuard`). Memory
  connections report too.

A hook is attached at three levels (`docs/hooks.md` of leyyo/common-mono, section 1.1):

| Level             | Call                                                          | Reaches                        |
| ----------------- | ------------------------------------------------------------- | ------------------------------ |
| every data source | `sourceHooks.hook(h, { override? })` of `@leyyo/core`         | every connection of every area |
| this area         | `vectors.hook(h, { override? })`                              | every vector connection        |
| one connection    | `VectorQdrant.create('docs').configure(...).hook(h).attach()` | that connection only           |

- A connection without hooks of its own sends to every default (every data source, then `vectors`).
- A connection with hooks of its own sends only to them; `.hook(...)` may be called several times
  on a setup, each call adds a hook.
- A default attached with `override: true` takes the events also of connections with hooks of
  their own, and their own hooks are skipped then.
- A store built on another repo's connection (`dsr.5`) never gives its own hooks to that
  connection: a shared root reports to its own setup's hooks, and a root the store opens for
  itself to the defaults (vector-t247).

## Optional stores

Every store is required: an eager one that cannot open at bootstrap stops the start, any other
fails its first call with the error of its open and is tried again on the next. A store the
application can run without says so where it is defined:

```ts
VectorQdrant.named('docs').configure(VECTOR_QDRANT_CONFIG).optional();
```

When it cannot open (at bootstrap or on its first call), it is logged once as down (`connections` of
`@leyyo/core`) and tried again in the background; its operations fail at once with
`VectorUnavailableError` until it is back, logged once too. An operation that fails with
`VectorUnavailableError` marks it down the same way; refused credentials or grants
(`VectorAuthenticationError`, 500) and a call that ran out of time (`VectorTimeoutError`, 504) fail
that call only. Its health check shows `required: false`, and `usedBy` lists the classes that inject
it (`@InjectVector`).

## Health and metrics

`VectorHost` gives every store a non-critical health check, `vector-<name>` (`ping()` once the store
is open; before, `UP` with `{ connection: 'idle' }` for an optional store, while a required one is
opened by the check), through `healthChecks` of `@leyyo/core`, and
`vectorMetrics` measures the operations through `metricFactory` of `@leyyo/core`:

| Metric                              | Labels                       |
| ----------------------------------- | ---------------------------- |
| `vector_operations_total`           | `connection`, `op`, `result` |
| `vector_operation_duration_seconds` | `connection`, `op`           |

`op` is `connect`, `ping` (the health check), `has-collection`, `create-collection`,
`drop-collection`, `upsert`, `get`, `delete`, `query` or `count`; `result` is `ok`, `not-found` (a
`get` that found none of its ids) or `error`. They are measured in the base, so every driver has
them. The labels never hold a collection, an id, a vector or a filter (vector-t62). The checks run and the
metrics reach the metrics endpoint once the application imports `@leyyo/app-infra`, which plugs
into these contracts; without it nothing is checked or measured. `vectorMetrics` is not `metrics` of a store, which lists its distance metrics.

<!-- lists:start -->

## Environment variables

| Key            | Type                 | Default    | Secret | Aliases |
| -------------- | -------------------- | ---------- | ------ | ------- |
| `VECTOR_EAGER` | boolean \| undefined | (optional) |        |         |

`VectorConfig` (`VECTOR_CONFIG`), for every vector store of the process; it wins over the same key
of a driver's config (`VECTOR_{DRIVER}_EAGER`) and over `.configure(...)`.

## Errors

The error classes the package defines.

| Error                       | Extends                   | Message                                                                    |
| --------------------------- | ------------------------- | -------------------------------------------------------------------------- |
| `VectorAuthenticationError` | `BaseError`               | Vector store {{connection}} refused the credentials or a grant ({{op}})    |
| `VectorDatabaseError`       | `BaseError`               | Vector store {{connection}} failed ({{op}})                                |
| `VectorQueryError`          | `BaseError`               | Vector store {{connection}} could not run the call ({{op}})                |
| `VectorQuotaError`          | `TooManyRequestsError`    | Vector store {{connection}} refused the call: a limit was reached ({{op}}) |
| `VectorTimeoutError`        | `GatewayTimeoutError`     | Vector store {{connection}} did not finish the call in time ({{op}})       |
| `VectorUnavailableError`    | `ServiceUnavailableError` | Vector store {{connection}} is unavailable ({{op}})                        |

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                               | Message                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------- |
| `leyyo.vector.ambiguous-share`     | Several connections have the parameters of this vector store                            |
| `leyyo.core.setup.attached`        | This vector setup is already attached; create a new one                                 |
| `leyyo.vector.duplicate-name`      | A vector store of this name is already attached                                         |
| `leyyo.vector.eager-request`       | ${driver} (${this.name}) opens a client per request and cannot open at start (${given}) |
| `leyyo.vector.invalid-collection`  | A collection name is snake_case, 3 to 45 characters                                     |
| `leyyo.vector.invalid-id`          | An id is a text of 1 to ${String(MAX_ID)} characters                                    |
| `leyyo.vector.invalid-marker-key`  | Invalid marker key: ${key}                                                              |
| `leyyo.vector.invalid-name`        | A vector store name is kebab-case                                                       |
| `leyyo.vector.invalid-query`       | Invalid query: ${reason}                                                                |
| `leyyo.vector.invalid-record`      | A record id is given twice                                                              |
| `leyyo.vector.invalid-spec`        | Invalid collection spec: ${reason}                                                      |
| `leyyo.vector.missing-options`     | A vector setup needs .configure(...) before .attach()                                   |
| `leyyo.vector.no-compare-and-set`  | ${tech} (${name}) cannot write a marker atomically                                      |
| `leyyo.vector.no-filter`           | This vector store cannot filter                                                         |
| `leyyo.vector.not-found`           | No vector store of this name                                                            |
| `leyyo.vector.not-open`            | The native client exists once the connection is open                                    |
| `leyyo.core.setup.repeated-option` | .${method}() can be called once on a vector setup                                       |
| `leyyo.vector.unsupported-metric`  | This vector store has no collections of this metric                                     |
| `leyyo.vector.unsupported-scope`   | ${driver} (${this.name}) does not run with the connection scope ${scope}                |
| `leyyo.vector.wrong-class`         | The vector store of this name is of another class                                       |

## Literals

| Type                    | List                         | Values                                                   |
| ----------------------- | ---------------------------- | -------------------------------------------------------- |
| `VectorConnectionScope` | `VectorConnectionScopeItems` | `process`, `request`                                     |
| `VectorFieldType`       | `VectorFieldTypeItems`       | `string`, `number`, `boolean`                            |
| `VectorFilterOp`        | `VectorFilterOpItems`        | `eq`, `not-eq`, `gt`, `gte`, `lt`, `lte`, `in`, `not-in` |
| `VectorMetric`          | `VectorMetricItems`          | `cosine`, `euclidean`, `dot`                             |

<!-- lists:end -->
