import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { vectors } from '@leyyo/vector';
import { VECTOR_QDRANT_CONFIG, VectorQdrant } from '@leyyo/vector-qdrant';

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
  test('[vector-t235] off loopback an http:// url is refused at attach in production; https and loopback go', () => {
    load('production');
    assert.equal(
      testTool.codeOf(() =>
        VectorQdrant.create()
          .configure({ url: 'http://qdrant.internal:6333', apiKey: 'k' })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    vectors.$testReset();
    VectorQdrant.create().configure({ url: 'https://qdrant.internal:6333', apiKey: 'k' }).attach();
    vectors.$testReset();
    VectorQdrant.create().configure({ url: 'http://localhost:6333', apiKey: 'k' }).attach();
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[vector-t236] an exception with a reason is accepted in production, from the options or VECTOR_QDRANT_INSECURE_REASON', () => {
    load('production', {
      VECTOR_QDRANT_URL: 'http://qdrant.internal:6333',
      VECTOR_QDRANT_INSECURE_REASON: 'mTLS by the mesh',
    });
    VectorQdrant.create().configure(VECTOR_QDRANT_CONFIG).attach().$leyyo.options();
    VectorQdrant.create('docs')
      .configure({
        url: 'http://docs.internal:6333',
        insecure: { reason: 'legacy server on a closed network' },
      })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'qdrant', name: 'main', tls: 'none', reason: 'mTLS by the mesh' },
      { kind: 'qdrant', name: 'docs', reason: 'legacy server on a closed network' },
    ]);
    assert.equal(
      testTool.codeOf(() =>
        VectorQdrant.create('blank')
          .configure({ url: 'http://docs.internal:6333', insecure: { reason: '' } })
          .attach(),
      ),
      'leyyo.core.transport.no-reason',
    );
  });
});
