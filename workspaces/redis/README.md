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

                        ░██░██
                        ░██
░██░████░███████  ░████████░██ ░███████
░███   ░██    ░██░██    ░██░██░██
░██    ░█████████░██    ░██░██ ░███████
░██    ░██       ░██   ░███░██       ░██
░██     ░███████  ░█████░██░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 redis
🟩 experimental
🟩 node-only

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

Runtime: Node.js only (@leyyo/cache-redis).

# @leyyo/vector-redis

The Redis driver of `@leyyo/vector`, on the Redis Query Engine (Redis 8 or Redis Stack), on a
connection of `@leyyo/cache-redis`.

```ts
import { VECTOR_REDIS_CONFIG, VectorRedis } from '@leyyo/vector-redis';

// VECTOR_REDIS_*, or CACHE_REDIS_* (except the URL)
const docs = VectorRedis.create().configure(VECTOR_REDIS_CONFIG).attach();

// or the options in code, with node-redis's own options
VectorRedis.create('docs')
  .configure({ url: 'redis://localhost:6379', keyPrefix: 'vector:' })
  .native({ socket: { connectTimeout: 5000 } })
  .attach();
```

A record is the hash `vector:<collection>:<id>`; the collection is the index `vector:<collection>`
(`keyPrefix` for another start). Filters use the declared fields only. `VECTOR_REDIS_*`
(`VectorRedisConfig`) is the config of `@leyyo/cache-redis` under its own prefix: a key that is not
set falls back to `CACHE_REDIS_*`, except the URL, which is a secret. When it opens, the store
shares an attached `CacheRedis` with the same `url` and `prefix` (and no `.native(...)`; `keyPrefix`
and `timeoutMs` don't count), or opens one of its own with the options of `.native(...)`, which it
closes with itself; a shared one stays its own host's. Redis keeps data in memory: use a Redis kept
for vectors, with persistence, never the cache one.

The store runs on one Redis server only: the Query Engine does not span the shards
of a Redis Cluster, and a proxy such as Twemproxy does not pass its commands. A cluster or a proxy
is the developer error `leyyo.cache.redis.not-single-server` (of `@leyyo/cache-redis`,
`redisSingleServer`) when the store opens (on its first call, or at the start when it is eager),
also for an optional store: a shared cache connection set up
with `.cluster()` or `.proxy()` before anything connects, and then whatever the server answers
(`PING`, `INFO cluster`), so a URL given without `.cluster()` hides nothing. Its own connection is
set up with `.singleServer(...)` of `@leyyo/cache-redis`, which asks the server before it opens;
a shared cache connection set up as one server has asked its own server the same way, and gives
`leyyo.cache.redis.wrong-topology` when it is wrong.

**Behaviour change (2026-12-25):** a call takes at most `timeoutMs`, 30 s by default (it was 5
minutes): a single Redis answers one command at a time, so a longer call has lost its connection.
The client is then replaced (`commandTimeoutMs` bounds the ping that finds out), so the next call
works (vector-t279). A write that ran out of time may still be applied when the server comes back;
writing the same id again is safe.

**Behaviour change (2026-12-24):** text fields are compared in their case. Before, `eq 'acme'`
found `Acme` too (vector-t262, vector-t265). A collection made before cannot be changed in place,
so a filter on a text of it is refused with `VectorQueryError` (`reason: 'inexact-field'`) instead
of answering with the records of others; filters on numbers and booleans go on. Fix: create the
collection again (under a new name, to go on reading the old one meanwhile) and write its records
again.

The names `id`, `embedding` and `metadata` are the driver's own: a filter field cannot take one
(`leyyo.vector.redis.reserved-field`); metadata may (vector-t264).

**Redis Sentinel is not supported.** The driver runs on node-redis, through `@leyyo/cache-redis`,
which does not follow a failover: a connection to the primary stays on the old server when the
sentinels promote another one. A `CacheIoredis`, which follows one, cannot be shared here: the driver
uses the `ft` commands of node-redis. Earlier versions of this README named Sentinel as supported; it never was
(decided by proposal, 2026-12-24).

A store opens on its first call (an upsert, a query, a ping); `eager` (`VECTOR_REDIS_EAGER`, which
falls back to `CACHE_REDIS_EAGER` like the other keys, or `VECTOR_EAGER` for every store, which
wins) opens it at bootstrap. So `CACHE_REDIS_EAGER=true` makes this store eager too, unless
`VECTOR_REDIS_EAGER` says otherwise. Its config is read and checked at bootstrap either way, and
`.native` exists once it is open (after its first call or `await store.connect()`).

<!-- lists:start -->

## Markers

The markers (`getMarker`, `setMarkerIf`) are string keys `{keyPrefix}leyyo_vector_markers:{key}`
(`vector:leyyo_vector_markers:...` by default): small keyed texts for leases and locks across
processes, not vector records; no vector index (`ON HASH`) takes them in. A create is `SET NX`
(one taker wins), a change or a removal a Lua script that compares and writes as one command.

## Environment variables

| Key                               | Type                 | Default                                        | Secret | Aliases |
| --------------------------------- | -------------------- | ---------------------------------------------- | ------ | ------- |
| `VECTOR_REDIS_URL`                | text                 | (required)                                     | secret |         |
| `VECTOR_REDIS_PREFIX`             | text \| undefined    | (optional), else `CACHE_REDIS_PREFIX`          |        |         |
| `VECTOR_REDIS_COMMAND_TIMEOUT_MS` | integer              | `2000`, else `CACHE_REDIS_COMMAND_TIMEOUT_MS`  |        |         |
| `VECTOR_REDIS_INSECURE_REASON`    | text \| undefined    | (optional), else `CACHE_REDIS_INSECURE_REASON` |        |         |
| `VECTOR_REDIS_KEY_PREFIX`         | text \| undefined    | (optional), else `CACHE_REDIS_KEY_PREFIX`      |        |         |
| `VECTOR_REDIS_TIMEOUT_MS`         | integer \| undefined | (optional), else `CACHE_REDIS_TIMEOUT_MS`      |        |         |
| `VECTOR_REDIS_EAGER`              | boolean \| undefined | (optional), else `CACHE_REDIS_EAGER`           |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                                | Message                                   |
| ----------------------------------- | ----------------------------------------- |
| `leyyo.vector.redis.reserved-field` | The field \<reserved> is the driver's own |

## Literals

The package defines no literals.

<!-- lists:end -->
