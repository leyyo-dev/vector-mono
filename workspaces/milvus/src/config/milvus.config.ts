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

/** The FQN of `VectorMilvusConfig`, its token in `.configure(...)`. */
export const VECTOR_MILVUS_CONFIG = FQN.of('VectorMilvusConfig');

/**
 * The options of a Milvus store (Zilliz Cloud too). The other options of the client (TLS files,
 * the gRPC channel, retries, its own timeout, logging) go to `.native(...)`.
 */
export interface VectorMilvusOptions extends VectorOptions {
  /** The address of the gRPC API, e.g. `localhost:19530`, or the endpoint of Zilliz Cloud. */
  readonly address: string;
  /** The token (`user:password`, or the API key of Zilliz Cloud), instead of a user. */
  readonly token?: string | undefined;
  /** The user, with `password`; missing without authorization. */
  readonly username?: string | undefined;
  /** The password of `username`. */
  readonly password?: string | undefined;
  /** The database; `default` when missing. */
  readonly database?: string | undefined;
  /**
   * Whether the server is reached over TLS; when missing, on off loopback, and on loopback from the
   * address (`https://`).
   */
  readonly ssl?: boolean | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660): off loopback the
   * connection goes with TLS and the certificate verified (`ssl` defaults to on there); `ssl:
   * false` or `tls: { skipCertCheck: true }` of `.native(...)` is refused unless the store has
   * `insecure: { reason }`. The reason is required in `staging` and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
}

/**
 * The config of a Milvus store, `VECTOR_MILVUS_*`, read only when a store uses it
 * (`.configure(VECTOR_MILVUS_CONFIG)`). The Milvus client reads no environment variable, so there
 * are no aliases.
 */
@Config(VECTOR_MILVUS_CONFIG, { prefix: 'VECTOR_MILVUS', onDemand: true })
export class VectorMilvusConfig implements VectorMilvusOptions {
  /** `VECTOR_MILVUS_ADDRESS`: the address of the gRPC API. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  address!: string;
  /** `VECTOR_MILVUS_TOKEN`: the token, instead of a user. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  token: string | undefined;
  /** `VECTOR_MILVUS_USERNAME`: the user; missing without authorization. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  username: string | undefined;
  /** `VECTOR_MILVUS_PASSWORD`: the password of the user. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `VECTOR_MILVUS_DATABASE`: the database; `default` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  database: string | undefined;
  /** `VECTOR_MILVUS_SSL`: whether the server is reached over TLS; on off loopback when missing. */
  @Field('boolean | undefined')
  @Sealed()
  ssl: boolean | undefined;
  /** `VECTOR_MILVUS_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_MILVUS_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `VECTOR_MILVUS_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  @Sealed()
  insecure!: TransportInsecureConfig;
}
