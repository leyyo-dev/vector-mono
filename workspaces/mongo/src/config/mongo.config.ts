import { Config, Field } from '@leyyo/core';
import { DocumentMongodbConfig, type DocumentMongodbOptions } from '@leyyo/document-mongodb';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorMongoConfig`, its token in `.configure(...)`. */
export const VECTOR_MONGO_CONFIG = FQN.of('VectorMongoConfig');

/**
 * The options of a MongoDB vector store: those of the store of `@leyyo/document-mongodb` it runs
 * on, and how collections are made.
 */
export interface VectorMongoOptions extends DocumentMongodbOptions, VectorOptions {
  /** How long creating a collection waits for its search index to be queryable; 60 s by default. */
  readonly indexWaitMs?: number | undefined;
}

/**
 * The config of a MongoDB vector store, `VECTOR_MONGO_*`, read only when a store uses it
 * (`.configure(VECTOR_MONGO_CONFIG)`). It is `DocumentMongodbConfig` under its own prefix: a key that
 * is not set falls back to `DOCUMENT_MONGODB_*`, except the URL and the password, which are secrets
 * (`VECTOR_MONGO_URL` is set on its own).
 */
@Config(VECTOR_MONGO_CONFIG, {
  prefix: 'VECTOR_MONGO',
  onDemand: true,
  fallback: 'DOCUMENT_MONGODB',
})
export class VectorMongoConfig extends DocumentMongodbConfig implements VectorMongoOptions {
  /** `VECTOR_MONGO_INDEX_WAIT_MS`: how long a new search index may take; 60 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  indexWaitMs: number | undefined;
  /** `VECTOR_MONGO_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_MONGO_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  override eager: boolean | undefined = undefined;
}
