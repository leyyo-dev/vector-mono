import {
  Alias,
  Config,
  Field,
  Sealed,
  Secret,
  TransportInsecureConfig,
  type TransportInsecure,
} from '@leyyo/core';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorChromaConfig`, its token in `.configure(...)`. */
export const VECTOR_CHROMA_CONFIG = FQN.of('VectorChromaConfig');

/**
 * The options of a Chroma store. The other options of the client (headers, fetch options) go to
 * `.native(...)`.
 */
export interface VectorChromaOptions extends VectorOptions {
  /** The host of the server, e.g. `localhost`. */
  readonly host: string;
  /** The port of the server; 8000 when missing. */
  readonly port?: number | undefined;
  /** Whether the server is reached over HTTPS; when missing, on off loopback and off on loopback. */
  readonly ssl?: boolean | undefined;
  /** The tenant; the server's default when missing. */
  readonly tenant?: string | undefined;
  /** The database; the server's default when missing. */
  readonly database?: string | undefined;
  /** The token sent as `x-chroma-token` (the API key of Chroma Cloud); missing without auth. */
  readonly apiKey?: string | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660): off loopback the
   * connection goes over HTTPS (`ssl` defaults to on there); `ssl: false` is refused unless the
   * store has `insecure: { reason }`. The reason is required in `staging` and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
}

/**
 * The config of a Chroma store, `VECTOR_CHROMA_*`, read only when a store uses it
 * (`.configure(VECTOR_CHROMA_CONFIG)`). The client's own variables are aliases: `CHROMA_TENANT`
 * and `CHROMA_DATABASE`; the API key is a secret, so `CHROMA_API_KEY` is not.
 */
@Config(VECTOR_CHROMA_CONFIG, { prefix: 'VECTOR_CHROMA', onDemand: true })
export class VectorChromaConfig implements VectorChromaOptions {
  /** `VECTOR_CHROMA_HOST`: the host of the server. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  host!: string;
  /** `VECTOR_CHROMA_PORT`: the port of the server; 8000 when missing. */
  @Field('leyyo.core.Integer | undefined')
  @Sealed()
  port: number | undefined;
  /** `VECTOR_CHROMA_SSL`: whether the server is reached over HTTPS; on off loopback when missing. */
  @Field('boolean | undefined')
  @Sealed()
  ssl: boolean | undefined;
  /** `VECTOR_CHROMA_TENANT`, or `CHROMA_TENANT`. */
  @Field('leyyo.core.PlainText | undefined')
  @Alias('CHROMA_TENANT')
  @Sealed()
  tenant: string | undefined;
  /** `VECTOR_CHROMA_DATABASE`, or `CHROMA_DATABASE`. */
  @Field('leyyo.core.PlainText | undefined')
  @Alias('CHROMA_DATABASE')
  @Sealed()
  database: string | undefined;
  /** `VECTOR_CHROMA_API_KEY`: the token; missing without auth. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKey: string | undefined;
  /** `VECTOR_CHROMA_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_CHROMA_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `VECTOR_CHROMA_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  @Sealed()
  insecure!: TransportInsecureConfig;
}
