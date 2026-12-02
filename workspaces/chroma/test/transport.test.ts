import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { vectors } from '@leyyo/vector';
import { VECTOR_CHROMA_CONFIG, VectorChroma } from '@leyyo/vector-chroma';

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
  test('[vector-t237] off loopback ssl: false is refused at attach in production; the default (TLS there) and loopback go', () => {
    load('production');
    assert.equal(
      testTool.codeOf(() =>
        VectorChroma.create()
          .configure({ host: 'chroma.internal', ssl: false, apiKey: 'k' })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    vectors.$testReset();
    VectorChroma.create().configure({ host: 'chroma.internal', apiKey: 'k' }).attach();
    vectors.$testReset();
    VectorChroma.create().configure({ host: '127.0.0.1', port: 8000, ssl: false }).attach();
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[vector-t238] an exception with a reason is accepted in production, from the options or VECTOR_CHROMA_INSECURE_REASON', () => {
    load('production', {
      VECTOR_CHROMA_HOST: 'chroma.internal',
      VECTOR_CHROMA_SSL: 'false',
      VECTOR_CHROMA_INSECURE_REASON: 'mTLS by the mesh',
    });
    VectorChroma.create().configure(VECTOR_CHROMA_CONFIG).attach().$leyyo.options();
    VectorChroma.create('docs')
      .configure({
        host: 'docs.internal',
        ssl: false,
        insecure: { reason: 'legacy server on a closed network' },
      })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'chroma', name: 'main', tls: 'none', reason: 'mTLS by the mesh' },
      { kind: 'chroma', name: 'docs', reason: 'legacy server on a closed network' },
    ]);
    assert.equal(
      testTool.codeOf(() =>
        VectorChroma.create('blank')
          .configure({ host: 'docs.internal', ssl: false, insecure: { reason: '' } })
          .attach(),
      ),
      'leyyo.core.transport.no-reason',
    );
  });
});
