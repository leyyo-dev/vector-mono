import './guard.ts';

export {
  AwsVectorSetup,
  AwsVectorStore,
  type AwsVectorOptions,
  type AwsVectorSetupOptions,
} from './aws.ts';
// The only S3 Vectors client of the process; applications import it from here.
export * as s3vectors from '@aws-sdk/client-s3vectors';
