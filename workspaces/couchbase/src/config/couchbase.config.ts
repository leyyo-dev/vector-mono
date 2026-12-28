import { Config, Field } from '@leyyo/core';
import { DocumentCouchbaseConfig, type DocumentCouchbaseOptions } from '@leyyo/document-couchbase';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorCouchbaseConfig`, its token in `.configure(...)`. */
export const VECTOR_COUCHBASE_CONFIG = FQN.of('VectorCouchbaseConfig');

/**
 * The options of a Couchbase vector store: those of the store of `@leyyo/document-couchbase` it
 * runs on (`url`, `username`, `password`, `bucket`, `scope`).
 */
export interface VectorCouchbaseOptions extends DocumentCouchbaseOptions, VectorOptions {}

/**
 * The config of a Couchbase vector store, `VECTOR_COUCHBASE_*`, read only when a store uses it
 * (`.configure(VECTOR_COUCHBASE_CONFIG)`). It is `DocumentCouchbaseConfig` under its own prefix: a
 * key that is not set falls back to `DOCUMENT_COUCHBASE_*`, except the password, which is a secret
 * (`VECTOR_COUCHBASE_PASSWORD` is set on its own).
 */
@Config(VECTOR_COUCHBASE_CONFIG, {
  prefix: 'VECTOR_COUCHBASE',
  onDemand: true,
  fallback: 'DOCUMENT_COUCHBASE',
})
export class VectorCouchbaseConfig
  extends DocumentCouchbaseConfig
  implements VectorCouchbaseOptions
{
  /** `VECTOR_COUCHBASE_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_COUCHBASE_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  override eager: boolean | undefined = undefined;
}
