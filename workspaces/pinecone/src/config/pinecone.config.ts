import { Alias, Config, Field, Sealed, Secret } from '@leyyo/core';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorPineconeConfig`, its token in `.configure(...)`. */
export const VECTOR_PINECONE_CONFIG = FQN.of('VectorPineconeConfig');

/**
 * The options of a Pinecone store: the API key, the control plane and where new indexes run. The
 * other options of the client (headers, retries, a fetch of its own) go to `.native(...)`.
 */
export interface VectorPineconeOptions extends VectorOptions {
  /** The API key of the project. */
  readonly apiKey: string;
  /** Another control plane than `https://api.pinecone.io`. */
  readonly controllerHostUrl?: string | undefined;
  /** The cloud of new managed indexes (`aws`, `gcp`, `azure`); `aws` when missing. */
  readonly cloud?: string | undefined;
  /** The region of new managed indexes; `us-east-1` when missing. */
  readonly region?: string | undefined;
  /** A bring-your-own-compute environment; new indexes run there instead of managed. */
  readonly environment?: string | undefined;
}

/**
 * The config of a Pinecone store, `VECTOR_PINECONE_*`, read only when a store uses it
 * (`.configure(VECTOR_PINECONE_CONFIG)`). The client's own `PINECONE_CONTROLLER_HOST` is an
 * alias; the API key is a secret, so `PINECONE_API_KEY` is not.
 */
@Config(VECTOR_PINECONE_CONFIG, { prefix: 'VECTOR_PINECONE', onDemand: true })
export class VectorPineconeConfig implements VectorPineconeOptions {
  /** `VECTOR_PINECONE_API_KEY`: the API key of the project. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `VECTOR_PINECONE_CONTROLLER_HOST_URL`, or `PINECONE_CONTROLLER_HOST`. */
  @Field('leyyo.core.PlainText | undefined')
  @Alias('PINECONE_CONTROLLER_HOST')
  @Sealed()
  controllerHostUrl: string | undefined;
  /** `VECTOR_PINECONE_CLOUD`: the cloud of new managed indexes; `aws` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  cloud: string | undefined;
  /** `VECTOR_PINECONE_REGION`: the region of new managed indexes; `us-east-1` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  region: string | undefined;
  /** `VECTOR_PINECONE_ENVIRONMENT`: a bring-your-own-compute environment of new indexes. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  environment: string | undefined;
  /** `VECTOR_PINECONE_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_PINECONE_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
