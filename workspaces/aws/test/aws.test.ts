import { afterEach, describe, expect, it } from 'vitest';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { AwsVectorStore } from '@leyyo/vector-aws';

// Runs against Amazon S3 Vectors when S3_VECTORS_BUCKET names a vector bucket (credentials and
// region from the environment, as the AWS SDK reads them); skipped otherwise.
const bucket = process.env['S3_VECTORS_BUCKET'];

/** A client that reaches nobody. */
const NOWHERE = {
  endpoint: 'http://127.0.0.1:1',
  region: 'us-east-1',
  credentials: { accessKeyId: 'x', secretAccessKey: 'x' },
  maxAttempts: 1,
};

describe.skipIf(bucket === undefined)('[2] the shared suite on S3 Vectors', () => {
  vectorSuite(2, {
    attach: (name) =>
      AwsVectorStore.create(name)
        .s3vectors({ vectorBucketName: bucket ?? '' })
        .attach(),
  });
});

describe('[3.1] S3 Vectors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] an endpoint that cannot be reached stops connect', async () => {
    const store = AwsVectorStore.create('missing')
      .s3vectors({ vectorBucketName: 'x', client: NOWHERE })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  });

  it('[3.1.2] has no dot collections', () => {
    const store = AwsVectorStore.create('metrics')
      .s3vectors({ vectorBucketName: 'x', client: NOWHERE })
      .attach();
    expect(store.metrics).toEqual(['cosine', 'euclidean']);
  });
});
