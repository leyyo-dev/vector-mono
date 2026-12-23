import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { VectorDatabaseError, VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import { VECTOR_AWS_CONFIG, VectorAws, VectorAwsConfig } from '@leyyo/vector-aws';
import { vitestKit } from '@leyyo/test/vitest';

// Runs against Amazon S3 Vectors when VECTOR_AWS_BUCKET names a vector bucket (with
// VECTOR_AWS_REGION; credentials from the environment, as the AWS SDK reads them); skipped
// otherwise.
const env = testTool.envOf('VECTOR_AWS');
const bucket = env['bucket'];
const region = env['region'];

/** Options of a store that reaches nobody, and the client's credentials and tries. */
const NOWHERE = { bucket: 'x', endpoint: 'http://127.0.0.1:1', region: 'us-east-1' };
const NOWHERE_CLIENT = { credentials: { accessKeyId: 'x', secretAccessKey: 'x' }, maxAttempts: 1 };

describe.skipIf(bucket === undefined)('the shared suite on S3 Vectors', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-aws',
    target: 'Amazon S3 Vectors',
    kind: 'account',
  });
  vectorSuite(2, {
    attach: (name) =>
      VectorAws.create(name)
        .configure({ bucket: bucket ?? '', ...(region === undefined ? {} : { region }) })
        .attach(),
  });
});

describe('S3 Vectors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t21] an endpoint that cannot be reached stops connect', async () => {
    const store = VectorAws.create('missing').configure(NOWHERE).native(NOWHERE_CLIENT).attach();
    await assert.rejects(store.connect(), VectorUnavailableError);
    assert.equal(store.isConnected, false);
  });

  test('[vector-t22] has no dot collections', () => {
    const store = VectorAws.create('metrics').configure(NOWHERE).native(NOWHERE_CLIENT).attach();
    testMatch.same(store.metrics, ['cosine', 'euclidean']);
  });
});

describe('config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t23] VECTOR_AWS_* wins over the SDK variables, which are aliases', () => {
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

  test('[vector-t24] AWS_ENDPOINT_URL is the last alias of the endpoint', () => {
    for (const key of ['VECTOR_AWS_ENDPOINT', 'AWS_ENDPOINT_URL_S3VECTORS']) {
      vi.stubEnv(key, undefined);
    }
    vi.stubEnv('VECTOR_AWS_BUCKET', 'vectors');
    vi.stubEnv('AWS_ENDPOINT_URL', 'http://aws:4566');
    const store = VectorAws.create().configure(VECTOR_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), { endpoint: 'http://aws:4566' });
  });

  test('[vector-t25] a missing bucket stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_AWS_BUCKET', undefined);
    const store = VectorAws.create().configure(VECTOR_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await assert.rejects(store.connect(), ConfigLoadError);
  });

  test('[vector-t26] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorAwsConfig)[] = ['bucket', 'region', 'endpoint', 'timeoutMs'];
    testMatch.same(
      fields.filter((f) => registry.has(VectorAwsConfig, sealed, f)),
      ['bucket', 'region', 'endpoint'],
    );
  });

  test('[vector-t27] the credential fields of @leyyo/cloud-aws are read under VECTOR_AWS_*, sealed', () => {
    vi.stubEnv('VECTOR_AWS_BUCKET', 'vectors');
    vi.stubEnv('VECTOR_AWS_PROFILE', 'dev');
    vi.stubEnv('VECTOR_AWS_ROLE_ARN', 'arn:aws:iam::1:role/vectors');
    const store = VectorAws.create().configure(VECTOR_AWS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    testMatch.like(store.$leyyo.options(), {
      profile: 'dev',
      roleArn: 'arn:aws:iam::1:role/vectors',
    });
    assert.equal(registry.has(VectorAwsConfig, registry.get(Sealed), 'roleArn'), true);
  });

  test('[vector-t28] the keys of the options sign the requests, over the credentials of .native(...)', async () => {
    const authorizations: string[] = [];
    const server = createServer((request, response) => {
      authorizations.push(request.headers.authorization ?? '');
      response.writeHead(403, { 'content-type': 'application/json' });
      response.end('{"message":"denied"}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const store = VectorAws.create('keys')
        .configure({
          ...NOWHERE,
          endpoint: `http://127.0.0.1:${String(port)}`,
          accessKeyId: 'AKIDVECTOR',
          secretAccessKey: 'secret',
        })
        .native(NOWHERE_CLIENT)
        .attach();
      await assert.rejects(store.connect());
      assert.match(authorizations[0] ?? '', /Credential=AKIDVECTOR\//);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('[vector-t29] credential options that do not fit together fail at connect, before S3 Vectors', async () => {
    const store = VectorAws.create('partial')
      .configure({ ...NOWHERE, accessKeyId: 'AKIDTEST' })
      .attach();
    const error = await testTool.rejectionOf(store.connect());
    assert.equal((error as { code?: string }).code, 'leyyo.cloud.aws.partial-credentials');
  });
});

describe('errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t30] a 500 of the service is VectorDatabaseError; only an unavailable service marks it down', () => {
    const store = VectorAws.create('errors').configure(NOWHERE).attach();
    const named = (name: string): Error => Object.assign(new Error(name), { name });
    const error = store.mapError(named('InternalServerException'));
    assert.ok(error instanceof VectorDatabaseError);
    assert.ok(!(error instanceof VectorUnavailableError));
    assert.ok(
      store.mapError(named('ServiceUnavailableException')) instanceof VectorUnavailableError,
    );
  });
});

describe('the signal of a call', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t31] a request of S3 Vectors is aborted at timeoutMs, so the server sees it end', async () => {
    const closed: number[] = [];
    // A server that takes every request and never answers.
    const server = createServer((request) => {
      request.on('close', () => closed.push(Date.now()));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${String(port)}`;
    try {
      const startedAt = Date.now();
      const store = VectorAws.create('hung')
        .configure({ ...NOWHERE, endpoint: url, timeoutMs: 200 })
        .native(NOWHERE_CLIENT)
        .attach();
      await assert.rejects(store.connect(), VectorUnavailableError);
      for (let tries = 0; tries < 50 && closed.length === 0; tries++) {
        await testTool.settle(20);
      }
      assert.equal(closed.length, 1);
      assert.ok((closed[0] ?? 0) - startedAt < 2000);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
