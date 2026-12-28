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

/** The FQN of `VectorLanceConfig`, its token in `.configure(...)`. */
export const VECTOR_LANCE_CONFIG = FQN.of('VectorLanceConfig');

/**
 * The options of a LanceDB store. The other options of LanceDB's `connect` (storage options, the
 * read consistency interval, the session, the client config of LanceDB Cloud) go to `.native(...)`.
 */
export interface VectorLanceOptions extends VectorOptions {
  /** Where the database is: a folder, `memory://`, `s3://...` or `db://...` for LanceDB Cloud. */
  readonly uri: string;
  /** The API key of LanceDB Cloud; missing for a local database. */
  readonly apiKey?: string | undefined;
  /** The region of LanceDB Cloud; missing for a local database. */
  readonly region?: string | undefined;
  /** Another address of LanceDB Cloud, e.g. of a private deployment. */
  readonly hostOverride?: string | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660): off loopback a LanceDB
   * Cloud database (`db://`) is reached over `https://` with the certificate verified (a
   * `hostOverride` of `http://`, or `assertHostname: false` of `.native(...)`, is refused) unless
   * the store has `insecure: { reason }`. The reason is required in `staging` and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
}

/**
 * The config of a LanceDB store, `VECTOR_LANCE_*`, read only when a store uses it
 * (`.configure(VECTOR_LANCE_CONFIG)`). LanceDB reads no environment variable of its own for these.
 */
@Config(VECTOR_LANCE_CONFIG, { prefix: 'VECTOR_LANCE', onDemand: true })
export class VectorLanceConfig implements VectorLanceOptions {
  /** `VECTOR_LANCE_URI`: where the database is. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  uri!: string;
  /** `VECTOR_LANCE_API_KEY`: the API key of LanceDB Cloud. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKey: string | undefined;
  /** `VECTOR_LANCE_REGION`: the region of LanceDB Cloud. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  region: string | undefined;
  /** `VECTOR_LANCE_HOST_OVERRIDE`: another address of LanceDB Cloud. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  hostOverride: string | undefined;
  /** `VECTOR_LANCE_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_LANCE_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `VECTOR_LANCE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  @Sealed()
  insecure!: TransportInsecureConfig;
}
