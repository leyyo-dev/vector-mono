import {
  Config,
  Field,
  Sealed,
  Secret,
  TransportInsecureConfig,
  type TransportInsecure,
} from '@leyyo/core';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorQdrantConfig`, its token in `.configure(...)`. */
export const VECTOR_QDRANT_CONFIG = FQN.of('VectorQdrantConfig');

/**
 * The options of a Qdrant store. The other options of the client (its own request timeout,
 * headers, connections) go to `.native(...)`.
 */
export interface VectorQdrantOptions extends VectorOptions {
  /** The address of the server, e.g. `http://localhost:6333`; a path is the prefix of the API. */
  readonly url: string;
  /** The API key; missing for a server without authentication. */
  readonly apiKey?: string | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660): off loopback the `url`
   * is `https://` unless the store has `insecure: { reason }`. The reason is required in `staging`
   * and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
}

/**
 * The config of a Qdrant store, `VECTOR_QDRANT_*`, read only when a store uses it
 * (`.configure(VECTOR_QDRANT_CONFIG)`). The Qdrant client reads no environment variable, so there
 * are no aliases.
 */
@Config(VECTOR_QDRANT_CONFIG, { prefix: 'VECTOR_QDRANT', onDemand: true })
export class VectorQdrantConfig implements VectorQdrantOptions {
  /** `VECTOR_QDRANT_URL`: the address of the server. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  url!: string;
  /** `VECTOR_QDRANT_API_KEY`: the API key; missing without authentication. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKey: string | undefined;
  /** `VECTOR_QDRANT_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_QDRANT_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `VECTOR_QDRANT_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  @Sealed()
  insecure!: TransportInsecureConfig;
}
