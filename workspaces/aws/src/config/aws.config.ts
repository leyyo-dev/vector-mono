import { Alias, Config, Field, Sealed } from '@leyyo/core';
import { awsCredentials, type AwsCredentialsOptions } from '@leyyo/cloud-aws';
import type { VectorOptions } from '@leyyo/vector';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `VectorAwsConfig`, its token in `.configure(...)`. */
export const VECTOR_AWS_CONFIG = FQN.of('VectorAwsConfig');

/**
 * The options of an S3 Vectors store: the region and the credentials of `@leyyo/cloud-aws` (keys,
 * profile, role, web identity; the default chain of the AWS SDK without them), and those of S3
 * Vectors. A credential provider of `.native({ credentials })` is used when the options name none.
 */
export interface VectorAwsOptions extends VectorOptions, AwsCredentialsOptions {
  /** The vector bucket that holds the collections; it must exist. */
  readonly bucket: string;
  /** Another endpoint of S3 Vectors. */
  readonly endpoint?: string | undefined;
}

/**
 * The config of an S3 Vectors store, `VECTOR_AWS_*`, read only when a store uses it
 * (`.configure(VECTOR_AWS_CONFIG)`). The credential fields come from `@leyyo/cloud-aws`
 * (`VECTOR_AWS_REGION` or `AWS_REGION`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_SESSION_TOKEN`,
 * `_PROFILE`, `_ROLE_ARN`, `_ROLE_SESSION_NAME`, `_EXTERNAL_ID`, `_WEB_IDENTITY_TOKEN_FILE`). The
 * endpoint falls back to `AWS_ENDPOINT_URL_S3VECTORS` or `AWS_ENDPOINT_URL`.
 */
@Config(VECTOR_AWS_CONFIG, { prefix: 'VECTOR_AWS', onDemand: true })
export class VectorAwsConfig extends awsCredentials.fieldsOf(Object) implements VectorAwsOptions {
  /** `VECTOR_AWS_BUCKET`: the vector bucket of the collections. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  bucket!: string;
  /** `VECTOR_AWS_ENDPOINT`, or `AWS_ENDPOINT_URL_S3VECTORS`, `AWS_ENDPOINT_URL`. */
  @Field('leyyo.core.PlainText | undefined')
  @Alias('AWS_ENDPOINT_URL_S3VECTORS', 'AWS_ENDPOINT_URL')
  @Sealed()
  endpoint: string | undefined;
  /** `VECTOR_AWS_TIMEOUT_MS`: how long a call may take; 5 minutes when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  timeoutMs: number | undefined;
  /**
   * `VECTOR_AWS_EAGER`: the store opens at start; off when missing (it opens on its first call).
   * `VECTOR_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
