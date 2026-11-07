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

The Redis driver of `@leyyo/vector`, on the Redis Query Engine (Redis 8 or Redis Stack), with the
node-redis of `@leyyo/cache-redis`.

```ts
import { RedisVectorStore } from '@leyyo/vector-redis';

RedisVectorStore.create('docs')
  .redis({ url: 'redis://localhost:6379', keyPrefix: 'vector:' })
  .attach();
```

A record is the hash `vector:<collection>:<id>`; the collection is the index `vector:<collection>`.
Filters use the declared fields only. Redis keeps data in memory: use a Redis kept for vectors,
with persistence, never the cache one.
