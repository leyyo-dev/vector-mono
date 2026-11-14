import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { VectorUnavailableError, vectors } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector/testing';
import {
  VECTOR_WEAVIATE_CONFIG,
  VectorWeaviate,
  VectorWeaviateConfig,
} from '@leyyo/vector-weaviate';

// Runs against a server when VECTOR_WEAVIATE_HTTP_HOST is set (with VECTOR_WEAVIATE_HTTP_PORT,
// VECTOR_WEAVIATE_GRPC_PORT and VECTOR_WEAVIATE_API_KEY when needed); skipped otherwise.
const env = process.env;
const httpHost = env['VECTOR_WEAVIATE_HTTP_HOST'];
const server = {
  httpHost: httpHost ?? '',
  ...(env['VECTOR_WEAVIATE_HTTP_PORT'] === undefined
    ? {}
    : { httpPort: Number(env['VECTOR_WEAVIATE_HTTP_PORT']) }),
  ...(env['VECTOR_WEAVIATE_GRPC_PORT'] === undefined
    ? {}
    : { grpcPort: Number(env['VECTOR_WEAVIATE_GRPC_PORT']) }),
  ...(env['VECTOR_WEAVIATE_API_KEY'] === undefined
    ? {}
    : { apiKey: env['VECTOR_WEAVIATE_API_KEY'] }),
};

describe.skipIf(httpHost === undefined)('[2] the shared suite on Weaviate', () => {
  vectorSuite(2, {
    attach: (name) => VectorWeaviate.create(name).configure(server).attach(),
  });
});

describe('[3.1] Weaviate', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  it('[3.1.1] a server that cannot be reached stops connect', async () => {
    const store = VectorWeaviate.create('missing')
      .configure({ httpHost: '127.0.0.1', httpPort: 1, grpcPort: 1 })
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

  it('[3.2.1] reads VECTOR_WEAVIATE_*, and VECTOR_WEAVIATE_<NAME>_* for a named store', () => {
    vi.stubEnv('VECTOR_WEAVIATE_HTTP_HOST', 'weaviate');
    vi.stubEnv('VECTOR_WEAVIATE_HTTP_PORT', '8082');
    vi.stubEnv('VECTOR_WEAVIATE_HTTP_SECURE', 'true');
    vi.stubEnv('VECTOR_WEAVIATE_GRPC_PORT', '50052');
    vi.stubEnv('VECTOR_WEAVIATE_API_KEY', 'secret');
    vi.stubEnv('VECTOR_WEAVIATE_TIMEOUT_MS', '5000');
    vi.stubEnv('VECTOR_WEAVIATE_DOCS_HTTP_HOST', 'docs');
    const main = VectorWeaviate.create().configure(VECTOR_WEAVIATE_CONFIG).attach();
    const docs = VectorWeaviate.create('docs').configure(VECTOR_WEAVIATE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    expect(main.$leyyo.options()).toMatchObject({
      httpHost: 'weaviate',
      httpPort: 8082,
      httpSecure: true,
      grpcPort: 50052,
      apiKey: 'secret',
      timeoutMs: 5000,
    });
    expect(docs.$leyyo.options()).toMatchObject({ httpHost: 'docs' });
  });

  it('[3.2.2] a missing config stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_WEAVIATE_HTTP_HOST', undefined);
    const store = VectorWeaviate.create().configure(VECTOR_WEAVIATE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await expect(store.connect()).rejects.toBeInstanceOf(ConfigLoadError);
  });

  it('[3.2.3] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
    const sealed = registry.get(Sealed);
    const fields: (keyof VectorWeaviateConfig)[] = [
      'httpHost',
      'httpPort',
      'httpPath',
      'httpSecure',
      'grpcHost',
      'grpcPort',
      'grpcSecure',
      'apiKey',
      'timeoutMs',
    ];
    expect(fields.filter((f) => registry.has(VectorWeaviateConfig, sealed, f))).toEqual([
      'httpHost',
      'httpPort',
      'httpPath',
      'httpSecure',
      'grpcHost',
      'grpcPort',
      'grpcSecure',
      'apiKey',
    ]);
  });
});
