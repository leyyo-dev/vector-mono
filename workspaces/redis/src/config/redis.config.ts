import { Config, Field, Sealed } from '@leyyo/core';
import { CacheRedisConfig, type CacheRedisOptions } from '@leyyo/cache-redis';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorRedisConfig`, its token in `.configure(...)`. */
export const VECTOR_REDIS_CONFIG = FQN.of('VectorRedisConfig');

/**
 * The options of a Redis vector store: those of the connection of `@leyyo/cache-redis` it runs on
 * (`url`, `prefix`; the keys of the store use `keyPrefix` instead), and the start of its keys.
 */
export interface VectorRedisOptions extends CacheRedisOptions, VectorOptions {
  /** The start of every key and index of the store; `vector:` when missing. */
  readonly keyPrefix?: string | undefined;
}

/**
 * The config of a Redis vector store, `VECTOR_REDIS_*`, read only when a store uses it
 * (`.configure(VECTOR_REDIS_CONFIG)`). It is `CacheRedisConfig` under its own prefix: a key that is
 * not set falls back to `CACHE_REDIS_*`, except the URL, which is a secret (`VECTOR_REDIS_URL` is
 * set on its own).
 */
@Config(VECTOR_REDIS_CONFIG, {
  prefix: 'VECTOR_REDIS',
  onDemand: true,
  fallback: 'CACHE_REDIS',
})
export class VectorRedisConfig extends CacheRedisConfig implements VectorRedisOptions {
  /** `VECTOR_REDIS_KEY_PREFIX`: the start of every key and index; `vector:` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  keyPrefix: string | undefined;
  /** `VECTOR_REDIS_TIMEOUT_MS`: how long a call may take; 30 s when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_REDIS_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  override eager: boolean | undefined = undefined;
}
