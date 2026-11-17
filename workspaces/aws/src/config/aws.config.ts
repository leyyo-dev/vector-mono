import { Alias, Config, Field, Sealed } from '@leyyo/core';
import type { VectorOptions } from '@leyyo/vector';

/** The FQN of `VectorAwsConfig`, its token in `.configure(...)`. */
export const VECTOR_AWS_CONFIG = 'leyyo.vector.aws.VectorAwsConfig';

/**
 * The options of an S3 Vectors store. Credentials come from the default chain of the AWS SDK or
 * from `.native({ credentials })`.
 */
export interface VectorAwsOptions extends VectorOptions {
  /** The vector bucket that holds the collections; it must exist. */
  readonly bucket: string;
  /** The AWS region; the SDK's own (the profile) when missing. */
  readonly region?: string | undefined;
  /** Another endpoint of S3 Vectors. */
  readonly endpoint?: string | undefined;
}

/**
 * The config of an S3 Vectors store, `VECTOR_AWS_*`, read only when a store uses it
 * (`.configure(VECTOR_AWS_CONFIG)`). The AWS SDK's own variables are aliases: `AWS_REGION`, and
 * `AWS_ENDPOINT_URL_S3VECTORS` or `AWS_ENDPOINT_URL`.
 */
@Config(VECTOR_AWS_CONFIG, { prefix: 'VECTOR_AWS', onDemand: true })
export class VectorAwsConfig implements VectorAwsOptions {
  /** `VECTOR_AWS_BUCKET`: the vector bucket of the collections. */
  @Field('leyyo.core.PlainText') @Sealed() bucket!: string;
  /** `VECTOR_AWS_REGION`, or `AWS_REGION`. */
  @Field('leyyo.core.PlainText | undefined') @Alias('AWS_REGION') @Sealed() region:
    string | undefined;
  /** `VECTOR_AWS_ENDPOINT`, or `AWS_ENDPOINT_URL_S3VECTORS`, `AWS_ENDPOINT_URL`. */
  @Field('leyyo.core.PlainText | undefined')
  @Alias('AWS_ENDPOINT_URL_S3VECTORS', 'AWS_ENDPOINT_URL')
  @Sealed()
  endpoint: string | undefined;
  /** `VECTOR_AWS_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined') timeoutMs: number | undefined;
}
