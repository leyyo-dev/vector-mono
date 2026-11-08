import './guard.ts';

export { VECTOR_AWS_CONFIG, VectorAwsConfig, type VectorAwsOptions } from './config/aws.config.ts';
export { VectorAws, VectorAwsSetup, type VectorAwsNative } from './aws.ts';
// The only S3 Vectors client of the process; applications import it from here.
export * as s3vectors from '@aws-sdk/client-s3vectors';
