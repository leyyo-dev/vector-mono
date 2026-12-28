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

/** The FQN of `VectorWeaviateConfig`, its token in `.configure(...)`. */
export const VECTOR_WEAVIATE_CONFIG = FQN.of('VectorWeaviateConfig');

/**
 * The options of a Weaviate store: the HTTP and the gRPC address and the API key. The other
 * options of the client (other credentials, headers, proxies, its own timeouts) go to
 * `.native(...)`.
 */
export interface VectorWeaviateOptions extends VectorOptions {
  /** The host of the REST API, e.g. `localhost`. */
  readonly httpHost: string;
  /** The port of the REST API; 8080 when missing. */
  readonly httpPort?: number | undefined;
  /** A path in front of the REST API, e.g. `/weaviate` behind a proxy. */
  readonly httpPath?: string | undefined;
  /** Whether the REST API is reached over TLS; when missing, on off loopback and off on loopback. */
  readonly httpSecure?: boolean | undefined;
  /** The host of the gRPC API; `httpHost` when missing. */
  readonly grpcHost?: string | undefined;
  /** The port of the gRPC API; 50051 when missing. */
  readonly grpcPort?: number | undefined;
  /**
   * Whether the gRPC API is reached over TLS; `httpSecure` when missing, and without it on off
   * loopback and off on loopback.
   */
  readonly grpcSecure?: boolean | undefined;
  /** The API key; missing for anonymous access or other credentials of `.native(...)`. */
  readonly apiKey?: string | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660): off loopback the REST
   * and gRPC APIs go with TLS (`httpSecure` and `grpcSecure` default to on there); `httpSecure:
   * false` or `grpcSecure: false` is refused unless the store has `insecure: { reason }`. The
   * reason is required in `staging` and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
}

/**
 * The config of a Weaviate store, `VECTOR_WEAVIATE_*`, read only when a store uses it
 * (`.configure(VECTOR_WEAVIATE_CONFIG)`). The Weaviate client reads no environment variable, so
 * there are no aliases.
 */
@Config(VECTOR_WEAVIATE_CONFIG, { prefix: 'VECTOR_WEAVIATE', onDemand: true })
export class VectorWeaviateConfig implements VectorWeaviateOptions {
  /** `VECTOR_WEAVIATE_HTTP_HOST`: the host of the REST API. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  httpHost!: string;
  /** `VECTOR_WEAVIATE_HTTP_PORT`: the port of the REST API; 8080 when missing. */
  @Field('leyyo.core.Integer | undefined')
  @Sealed()
  httpPort: number | undefined;
  /** `VECTOR_WEAVIATE_HTTP_PATH`: a path in front of the REST API. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  httpPath: string | undefined;
  /**
   * `VECTOR_WEAVIATE_HTTP_SECURE`: whether the REST API is reached over TLS; on off loopback when
   * missing.
   */
  @Field('boolean | undefined')
  @Sealed()
  httpSecure: boolean | undefined;
  /** `VECTOR_WEAVIATE_GRPC_HOST`: the host of the gRPC API; the HTTP host when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  grpcHost: string | undefined;
  /** `VECTOR_WEAVIATE_GRPC_PORT`: the port of the gRPC API; 50051 when missing. */
  @Field('leyyo.core.Integer | undefined')
  @Sealed()
  grpcPort: number | undefined;
  /** `VECTOR_WEAVIATE_GRPC_SECURE`: whether the gRPC API is reached over TLS. */
  @Field('boolean | undefined')
  @Sealed()
  grpcSecure: boolean | undefined;
  /** `VECTOR_WEAVIATE_API_KEY`: the API key; missing for anonymous access. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  apiKey: string | undefined;
  /** `VECTOR_WEAVIATE_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_WEAVIATE_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `VECTOR_WEAVIATE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  @Sealed()
  insecure!: TransportInsecureConfig;
}
