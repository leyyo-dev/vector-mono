import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { vectors } from '@leyyo/vector';
import { VECTOR_MILVUS_CONFIG, VectorMilvus } from '@leyyo/vector-milvus';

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
  test('[vector-t239] off loopback ssl: false or skipCertCheck is refused at attach in production; the default (verified TLS there) and loopback go', () => {
    load('production');
    assert.equal(
      testTool.codeOf(() =>
        VectorMilvus.create()
          .configure({ address: 'milvus.internal:19530', ssl: false, token: 't' })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    vectors.$testReset();
    assert.equal(
      testTool.codeOf(() =>
        VectorMilvus.create()
          .configure({ address: 'milvus.internal:19530', token: 't' })
          .native({ tls: { skipCertCheck: true } })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    vectors.$testReset();
    VectorMilvus.create()
      .configure({ address: 'milvus.internal:19530', token: 't' })
      .native({ tls: { rootCertPath: '/etc/ssl/milvus-ca.pem' } })
      .attach();
    vectors.$testReset();
    VectorMilvus.create()
      .configure({ address: 'localhost:19530', ssl: false, token: 't' })
      .attach();
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[vector-t240] an exception with a reason is accepted in production, from the options or VECTOR_MILVUS_INSECURE_REASON', () => {
    load('production', {
      VECTOR_MILVUS_ADDRESS: 'milvus.internal:19530',
      VECTOR_MILVUS_SSL: 'false',
      VECTOR_MILVUS_INSECURE_REASON: 'mTLS by the mesh',
    });
    VectorMilvus.create().configure(VECTOR_MILVUS_CONFIG).attach().$leyyo.options();
    VectorMilvus.create('docs')
      .configure({
        address: 'docs.internal:19530',
        ssl: false,
        insecure: { reason: 'legacy server on a closed network' },
      })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'milvus', name: 'main', tls: 'none', reason: 'mTLS by the mesh' },
      { kind: 'milvus', name: 'docs', reason: 'legacy server on a closed network' },
    ]);
    assert.equal(
      testTool.codeOf(() =>
        VectorMilvus.create('blank')
          .configure({ address: 'docs.internal:19530', ssl: false, insecure: { reason: '' } })
          .attach(),
      ),
      'leyyo.core.transport.no-reason',
    );
  });
});
