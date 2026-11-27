/**
 * The S3 Vectors client the driver uses, for applications that need it: `import { s3vectors } from '@leyyo/vector-aws/sdk'`. Kept
 * out of the main entry, so importing the driver loads no library; the driver loads it when a
 * store opens.
 */
export * as s3vectors from '@aws-sdk/client-s3vectors';
