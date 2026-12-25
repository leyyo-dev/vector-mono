import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, ConfigLoadError, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  VectorDatabaseError,
  VectorQueryError,
  vectors,
  VectorUnavailableError,
} from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';
import {
  VECTOR_WEAVIATE_CONFIG,
  VectorWeaviate,
  VectorWeaviateConfig,
} from '@leyyo/vector-weaviate';
import { vitestKit } from '@leyyo/test/vitest';

/** The network failure of undici's fetch, as the client libraries let it through. */
const fetchFailed = (): TypeError =>
  new TypeError('fetch failed', {
    cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }),
  });

// Runs against a server when VECTOR_WEAVIATE_HTTP_HOST is set (with VECTOR_WEAVIATE_HTTP_PORT,
// VECTOR_WEAVIATE_GRPC_PORT and VECTOR_WEAVIATE_API_KEY when needed); skipped otherwise.
const env = testTool.envOf('VECTOR_WEAVIATE');
const httpHost = env['httpHost'];
const server = {
  httpHost: httpHost ?? '',
  ...(env['httpPort'] === undefined ? {} : { httpPort: Number(env['httpPort']) }),
  ...(env['grpcPort'] === undefined ? {} : { grpcPort: Number(env['grpcPort']) }),
  ...(env['apiKey'] === undefined ? {} : { apiKey: env['apiKey'] }),
};

describe.skipIf(httpHost === undefined)('the shared suite on Weaviate', () => {
  vitestKit.useRealRun({
    package: '@leyyo/vector-weaviate',
    target: 'Weaviate (cr.weaviate.io/semitechnologies/weaviate:latest)',
    kind: 'container',
  });
  vectorSuite(2, {
    attach: (name) => VectorWeaviate.create(name).configure(server).attach(),
  });
});

describe('Weaviate', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test.skipIf(httpHost === undefined)(
    '[vector-t263] a text field indexed by word refuses a filter, and spaces around a text count',
    async () => {
      const store = VectorWeaviate.create('exact').configure(server).attach();
      await store.connect();
      const name = `exact_${String(process.pid)}`;
      await store.createCollection(name, { dimension: 2, fields: { tenant: 'string' } });
      await store.upsert(name, [
        { id: 'a', vector: [1, 0], metadata: { tenant: 'acme', loose: 'x' } },
        { id: 'b', vector: [1, 0], metadata: { tenant: ' acme', loose: 'x' } },
      ]);
      const query = async (field: string, value: string): Promise<string[]> => {
        const filter = [{ name: field, op: 'eq', values: [value] }] as const;
        return (await store.query(name, { vector: [1, 0], limit: 5, filter })).map((m) => m.id);
      };
      testMatch.same(await query('tenant', 'acme'), ['a']);
      testMatch.same(await query('tenant', ' acme'), ['b']);
      // Weaviate added the undeclared field on its own, indexed by word.
      await assert.rejects(query('loose', 'x'), (e: unknown) => {
        assert.ok(e instanceof VectorQueryError);
        testMatch.like(e.params, { field: 'loose', reason: 'inexact-field' });
        return true;
      });
      await store.dropCollection(name);
      await store.close();
    },
  );

  test('[vector-t206] a server that cannot be reached stops connect', async () => {
    const store = VectorWeaviate.create('missing')
      .configure({ httpHost: '127.0.0.1', httpPort: 1, grpcPort: 1 })
      .attach();
    await assert.rejects(store.connect(), VectorUnavailableError);
    assert.equal(store.isConnected, false);
  }, 30_000);
});

describe('config', () => {
  afterEach(() => {
    vectors.$testReset();
    config.$testReset();
    vi.unstubAllEnvs();
  });

  test('[vector-t207] reads VECTOR_WEAVIATE_*, and VECTOR_WEAVIATE_<NAME>_* for a named store', () => {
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
    testMatch.like(main.$leyyo.options(), {
      httpHost: 'weaviate',
      httpPort: 8082,
      httpSecure: true,
      grpcPort: 50052,
      apiKey: 'secret',
      timeoutMs: 5000,
    });
    testMatch.like(docs.$leyyo.options(), { httpHost: 'docs' });
  });

  test('[vector-t208] a missing config stops connect with the config error', async () => {
    vi.stubEnv('VECTOR_WEAVIATE_HTTP_HOST', undefined);
    const store = VectorWeaviate.create().configure(VECTOR_WEAVIATE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await assert.rejects(store.connect(), ConfigLoadError);
  });

  test('[vector-t209] the connection fields are sealed (dsr.9.1), the tuning ones are not', () => {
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
      'insecure',
    ];
    testMatch.same(
      fields.filter((f) => registry.has(VectorWeaviateConfig, sealed, f)),
      [
        'httpHost',
        'httpPort',
        'httpPath',
        'httpSecure',
        'grpcHost',
        'grpcPort',
        'grpcSecure',
        'apiKey',
        'insecure',
      ],
    );
  });
});

describe('errors', () => {
  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t210] only the network failure of fetch is VectorUnavailableError; another TypeError is a mistake', () => {
    const store = VectorWeaviate.create('errors').configure({ httpHost: '127.0.0.1' }).attach();
    assert.ok(store.mapError(fetchFailed()) instanceof VectorUnavailableError);
    const bug = store.mapError(new TypeError("Cannot read properties of undefined (reading 'id')"));
    assert.ok(bug instanceof VectorDatabaseError);
    assert.ok(!(bug instanceof VectorUnavailableError));
  });

  test('[vector-t211] a 500 of the server is VectorDatabaseError; only 502 and 503 are VectorUnavailableError', () => {
    const store = VectorWeaviate.create('statuses').configure({ httpHost: '127.0.0.1' }).attach();
    const answer = (code: number): Error =>
      Object.assign(new Error(`status ${String(code)}`), {
        name: 'WeaviateUnexpectedStatusCodeError',
        code,
      });
    for (const code of [500, 501]) {
      const error = store.mapError(answer(code));
      assert.ok(error instanceof VectorDatabaseError, String(code));
      assert.ok(!(error instanceof VectorUnavailableError), String(code));
    }
    assert.ok(store.mapError(answer(502)) instanceof VectorUnavailableError);
    assert.ok(store.mapError(answer(503)) instanceof VectorUnavailableError);
  });
});

describe('deleting records', () => {
  /** A fake client with one collection whose deleteMany answers with `answer`. */
  const clientOf = (answer: (size: number) => { failed: number; matches: number }) => {
    const sizes: number[] = [];
    const target = {
      filter: { byId: () => ({ containsAny: (uuids: string[]) => uuids }) },
      data: {
        deleteMany: (uuids: string[]) => {
          sizes.push(uuids.length);
          const { failed, matches } = answer(uuids.length);
          return Promise.resolve({ failed, matches, successful: matches - failed });
        },
      },
    };
    const native = { collections: { exists: () => Promise.resolve(true), use: () => target } };
    return { native, sizes };
  };
  const deleteOf = (store: VectorWeaviate) =>
    (
      store as unknown as {
        deleteRecords(native: unknown, collection: string, ids: readonly string[]): Promise<void>;
      }
    ).deleteRecords.bind(store);
  const idsOf = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => `r${String(index)}`);

  afterEach(() => {
    vectors.$testReset();
  });

  test('[vector-t212] deletes many ids in chunks of 1,000, below the server limit of one filter', async () => {
    const store = VectorWeaviate.create('chunks').configure({ httpHost: '127.0.0.1' }).attach();
    const { native, sizes } = clientOf((size) => ({ failed: 0, matches: size }));
    await deleteOf(store)(native, 'items', idsOf(12_345));
    testMatch.same(
      sizes,
      [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 345],
    );
  });

  test('[vector-t213] objects that Weaviate failed to delete stop the call with VectorDatabaseError', async () => {
    const store = VectorWeaviate.create('failed').configure({ httpHost: '127.0.0.1' }).attach();
    const { native } = clientOf((size) => ({ failed: 2, matches: size }));
    const error = await testTool.rejectionOf(deleteOf(store)(native, 'items', idsOf(3)));
    assert.ok(error instanceof VectorDatabaseError);
    testMatch.like(error.params, {
      connection: 'failed',
      op: 'delete',
      collection: 'items',
      failed: 2,
      matches: 3,
    });
  });
});
