import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { VectorDatabaseError, vectors, VectorUnavailableError } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import {
  VECTOR_PINECONE_CONFIG,
  VectorPinecone,
  VectorPineconeConfig,
} from '@leyyo/vector-pinecone';

/** The network failure of undici's fetch, as the client libraries let it through. */
const fetchFailed = (): TypeError =>
  new TypeError('fetch failed', {
    cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }),
  });

// Runs against Pinecone when VECTOR_PINECONE_API_KEY is set, VECTOR_PINECONE_CONTROLLER_HOST_URL
// giving another control plane; skipped otherwise. Pinecone Local does not take the API version
// of this client yet.
const env = testTool.envOf('VECTOR_PINECONE');
const apiKey = env['apiKey'];
const url = env['controllerHostUrl'];

describe.skipIf(apiKey === undefined)('[2] the shared suite on Pinecone', () => {
  vectorSuite(2, {
    attach: (name) =>
      VectorPinecone.create(name)
        .configure({
          apiKey: apiKey ?? '',
          ...(url === undefined ? {} : { controllerHostUrl: url }),
        })
        .attach(),
    settleMs: 20_000,
  });
});

describe('[3.1] Pinecone', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = VectorPinecone.create('missing')
      .configure({ apiKey: 'x', controllerHostUrl: 'http://127.0.0.1:1' })
      .native({ maxRetries: 0 })
      .attach();
    await expect(store.connect()).rejects.toThrow(VectorUnavailableError);
    expect(store.isConnected).toBe(false);
  }, 30_000);
});

describe('[3.2] config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  it('[3.2.1] reads VECTOR_PINECONE_*, PINECONE_CONTROLLER_HOST as an alias', () => {
    vi.stubEnv('VECTOR_PINECONE_CONTROLLER_HOST_URL', undefined);
    vi.stubEnv('VECTOR_PINECONE_API_KEY', 'secret');
    vi.stubEnv('PINECONE_CONTROLLER_HOST', 'http://pinecone:5080');
    vi.stubEnv('VECTOR_PINECONE_CLOUD', 'gcp');
    vi.stubEnv('VECTOR_PINECONE_REGION', 'europe-west4');
    vi.stubEnv('VECTOR_PINECONE_TIMEOUT_MS', '5000');
    const store = VectorPinecone.create().configure(VECTOR_PINECONE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(store.$leyyo.options()).toMatchObject({
      apiKey: 'secret',
      controllerHostUrl: 'http://pinecone:5080',
      cloud: 'gcp',
      region: 'europe-west4',
      timeoutMs: 5000,
    });
  });

  it('[3.2.2] PINECONE_API_KEY is no alias: a missing key stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_PINECONE_API_KEY', undefined);
    vi.stubEnv('PINECONE_API_KEY', 'secret');
    const store = VectorPinecone.create().configure(VECTOR_PINECONE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await expect(store.connect()).rejects.toBeInstanceOf(ConfigLoadError);
  });

  it('[3.2.3] a named store reads VECTOR_PINECONE_<NAME>_*', () => {
    vi.stubEnv('VECTOR_PINECONE_DOCS_API_KEY', 'docs-secret');
    const store = VectorPinecone.create('docs').configure(VECTOR_PINECONE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(store.$leyyo.options()).toMatchObject({ apiKey: 'docs-secret' });
  });

  it('[3.2.4] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorPineconeConfig)[] = [
      'apiKey',
      'controllerHostUrl',
      'cloud',
      'region',
      'environment',
      'timeoutMs',
    ];
    expect(fields.filter((f) => registry.has(VectorPineconeConfig, sealed, f))).toEqual([
      'apiKey',
      'controllerHostUrl',
      'cloud',
      'region',
      'environment',
    ]);
  });
});

describe('[3.3] errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.3.1] only the network failure of fetch is VectorUnavailableError; another TypeError is a mistake', () => {
    const store = VectorPinecone.create('errors').configure({ apiKey: 'x' }).attach();
    expect(store.mapError(fetchFailed())).toBeInstanceOf(VectorUnavailableError);
    const bug = store.mapError(new TypeError("Cannot read properties of undefined (reading 'id')"));
    expect(bug).toBeInstanceOf(VectorDatabaseError);
    expect(bug).not.toBeInstanceOf(VectorUnavailableError);
  });
});
