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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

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
set falls back to `CACHE_REDIS_*`, except the URL, which is a secret. At bootstrap the store shares
an attached `CacheRedis` with the same `url` and `prefix` (and no `.native(...)`; `keyPrefix` and
`timeoutMs` don't count), or opens one of its own with the options of `.native(...)`, which it
closes with itself; a shared one stays its own host's. Redis keeps data in memory: use a Redis kept
for vectors, with persistence, never the cache one.

<!-- lists:start -->

## Environment variables

| Key                       | Type                 | Default                               | Secret | Aliases |
| ------------------------- | -------------------- | ------------------------------------- | ------ | ------- |
| `VECTOR_REDIS_URL`        | text                 | (required)                            | secret |         |
| `VECTOR_REDIS_PREFIX`     | text \| undefined    | (optional), else `CACHE_REDIS_PREFIX` |        |         |
| `VECTOR_REDIS_KEY_PREFIX` | text \| undefined    | (optional)                            |        |         |
| `VECTOR_REDIS_TIMEOUT_MS` | integer \| undefined | (optional)                            |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The package defines no developer error codes.

## Literals

The package defines no literals.

<!-- lists:end -->
