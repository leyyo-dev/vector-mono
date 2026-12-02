import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { vectors } from '@leyyo/vector';
import { VECTOR_WEAVIATE_CONFIG, VectorWeaviate } from '@leyyo/vector-weaviate';

afterEach(() => {
  vectors.$testReset();
  config.$testReset();
  transportPolicy.$testReset();
});

/** Loads a config of `environment` with `env`. */
function load(environment: string, env: Record<string, string> = {}): void {
  config.load({ sources: [testTool.source({ DEPLOY_ENV: environment, ...env })] });
}

describe('transport policy (common-1660)', () => {
  test('[vector-t241] off loopback httpSecure: false or grpcSecure: false is refused at attach in production; the default (TLS there) and loopback go', () => {
    load('production');
    assert.equal(
      testTool.codeOf(() =>
        VectorWeaviate.create()
          .configure({ httpHost: 'weaviate.internal', httpSecure: false, apiKey: 'k' })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    vectors.$testReset();
    assert.equal(
      testTool.codeOf(() =>
        VectorWeaviate.create()
          .configure({ httpHost: 'weaviate.internal', grpcSecure: false, apiKey: 'k' })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    vectors.$testReset();
    VectorWeaviate.create().configure({ httpHost: 'weaviate.internal', apiKey: 'k' }).attach();
    vectors.$testReset();
    VectorWeaviate.create()
      .configure({ httpHost: '127.0.0.1', httpSecure: false, apiKey: 'k' })
      .attach();
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[vector-t242] an exception with a reason is accepted in production, from the options or VECTOR_WEAVIATE_INSECURE_REASON', () => {
    load('production', {
      VECTOR_WEAVIATE_HTTP_HOST: 'weaviate.internal',
      VECTOR_WEAVIATE_HTTP_SECURE: 'false',
      VECTOR_WEAVIATE_INSECURE_REASON: 'mTLS by the mesh',
    });
    VectorWeaviate.create().configure(VECTOR_WEAVIATE_CONFIG).attach().$leyyo.options();
    VectorWeaviate.create('docs')
      .configure({
        httpHost: 'docs.internal',
        httpSecure: false,
        insecure: { reason: 'legacy server on a closed network' },
      })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'weaviate', name: 'main', tls: 'none', reason: 'mTLS by the mesh' },
      { kind: 'weaviate-grpc', name: 'main', tls: 'none', reason: 'mTLS by the mesh' },
      { kind: 'weaviate', name: 'docs', reason: 'legacy server on a closed network' },
      { kind: 'weaviate-grpc', name: 'docs', reason: 'legacy server on a closed network' },
    ]);
    assert.equal(
      testTool.codeOf(() =>
        VectorWeaviate.create('blank')
          .configure({ httpHost: 'docs.internal', httpSecure: false, insecure: { reason: '' } })
          .attach(),
      ),
      'leyyo.core.transport.no-reason',
    );
  });
});
