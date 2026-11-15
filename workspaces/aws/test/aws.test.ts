import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import { VECTOR_AWS_CONFIG, VectorAws, VectorAwsConfig } from '@leyyo/vector-aws';

// Runs against Amazon S3 Vectors when VECTOR_AWS_BUCKET names a vector bucket (with
// VECTOR_AWS_REGION; credentials from the environment, as the AWS SDK reads them); skipped
// otherwise.
const env = testTool.envOf('VECTOR_AWS');
const bucket = env['bucket'];
const region = env['region'];

/** Options of a store that reaches nobody, and the client's credentials and tries. */
const NOWHERE = { bucket: 'x', endpoint: 'http://127.0.0.1:1', region: 'us-east-1' };
const NOWHERE_CLIENT = { credentials: { accessKeyId: 'x', secretAccessKey: 'x' }, maxAttempts: 1 };

describe.skipIf(bucket === undefined)('[2] the shared suite on S3 Vectors', () => {
  vectorSuite(2, {
    attach: (name) =>
      VectorAws.create(name)
        .configure({ bucket: bucket ?? '', ...(region === undefined ? {} : { region }) })
        .attach(),
  });
});

describe('[3.1] S3 Vectors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[3.1.1] an endpoint that cannot be reached stops connect', async () => {
    const store = VectorAws.create('missing').configure(NOWHERE).native(NOWHERE_CLIENT).attach();
    await assert.rejects(store.connect(), VectorUnavailableError);
    assert.equal(store.isConnected, false);
  });

  test('[3.1.2] has no dot collections', () => {
    const store = VectorAws.create('metrics').configure(NOWHERE).native(NOWHERE_CLIENT).attach();
    testMatch.same(store.metrics, ['cosine', 'euclidean']);
  });
});

describe('[3.2] config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[3.2.1] VECTOR_AWS_* wins over the SDK variables, which are aliases', () => {
    // The keys themselves would win over their aliases.
    vi.stubEnv('VECTOR_AWS_REGION', undefined);
    vi.stubEnv('VECTOR_AWS_ENDPOINT', undefined);
    vi.stubEnv('VECTOR_AWS_BUCKET', 'vectors');
    vi.stubEnv('VECTOR_AWS_TIMEOUT_MS', '5000');
    vi.stubEnv('AWS_REGION', 'eu-west-1');
    vi.stubEnv('AWS_ENDPOINT_URL_S3VECTORS', 'http://s3vectors:4566');
    vi.stubEnv('VECTOR_AWS_DOCS_BUCKET', 'docs');
    vi.stubEnv('VECTOR_AWS_DOCS_REGION', 'eu-central-1');
    const main = VectorAws.create().configure(VECTOR_AWS_CONFIG).attach();
    const docs = VectorAws.create('docs').configure(VECTOR_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(main.$leyyo.options(), {
      bucket: 'vectors',
      region: 'eu-west-1',
      endpoint: 'http://s3vectors:4566',
      timeoutMs: 5000,
    });
    testMatch.like(docs.$leyyo.options(), { bucket: 'docs', region: 'eu-central-1' });
  });

  test('[3.2.2] AWS_ENDPOINT_URL is the last alias of the endpoint', () => {
    for (const key of ['VECTOR_AWS_ENDPOINT', 'AWS_ENDPOINT_URL_S3VECTORS']) {
      vi.stubEnv(key, undefined);
    }
    vi.stubEnv('VECTOR_AWS_BUCKET', 'vectors');
    vi.stubEnv('AWS_ENDPOINT_URL', 'http://aws:4566');
    const store = VectorAws.create().configure(VECTOR_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { endpoint: 'http://aws:4566' });
  });

  test('[3.2.3] a missing bucket stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_AWS_BUCKET', undefined);
    const store = VectorAws.create().configure(VECTOR_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await assert.rejects(store.connect(), ConfigLoadError);
  });

  test('[3.2.4] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorAwsConfig)[] = ['bucket', 'region', 'endpoint', 'timeoutMs'];
    testMatch.same(
      fields.filter((f) => registry.has(VectorAwsConfig, sealed, f)),
      ['bucket', 'region', 'endpoint'],
    );
  });
});
