import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { vectors } from '@leyyo/vector';
import { VECTOR_LANCE_CONFIG, VectorLance } from '@leyyo/vector-lance';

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
  test('[vector-t243] off loopback an http:// hostOverride or assertHostname: false is refused at attach in production; LanceDB Cloud, local folders and loopback go', () => {
    load('production');
    assert.equal(
      testTool.codeOf(() =>
        VectorLance.create()
          .configure({
            uri: 'db://vectors',
            apiKey: 'k',
            hostOverride: 'http://lance.internal:8080',
          })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    vectors.$testReset();
    assert.equal(
      testTool.codeOf(() =>
        VectorLance.create()
          .configure({ uri: 'db://vectors', apiKey: 'k' })
          .native({ clientConfig: { tlsConfig: { assertHostname: false } } })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
    vectors.$testReset();
    VectorLance.create()
      .configure({ uri: 'db://vectors', apiKey: 'k', region: 'us-east-1' })
      .attach();
    vectors.$testReset();
    VectorLance.create().configure({ uri: '/var/lib/lance' }).attach();
    vectors.$testReset();
    VectorLance.create()
      .configure({ uri: 'db://vectors', apiKey: 'k', hostOverride: 'http://localhost:8080' })
      .attach();
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[vector-t244] an exception with a reason is accepted in production, from the options or VECTOR_LANCE_INSECURE_REASON', () => {
    load('production', {
      VECTOR_LANCE_URI: 'db://vectors',
      VECTOR_LANCE_HOST_OVERRIDE: 'http://lance.internal:8080',
      VECTOR_LANCE_INSECURE_REASON: 'mTLS by the mesh',
    });
    VectorLance.create().configure(VECTOR_LANCE_CONFIG).attach().$leyyo.options();
    VectorLance.create('docs')
      .configure({
        uri: 'db://docs',
        hostOverride: 'http://docs.internal:8080',
        insecure: { reason: 'legacy server on a closed network' },
      })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'lance', name: 'main', tls: 'none', reason: 'mTLS by the mesh' },
      { kind: 'lance', name: 'docs', reason: 'legacy server on a closed network' },
    ]);
    assert.equal(
      testTool.codeOf(() =>
        VectorLance.create('blank')
          .configure({
            uri: 'db://docs',
            hostOverride: 'http://docs.internal:8080',
            insecure: { reason: '' },
          })
          .attach(),
      ),
      'leyyo.core.transport.no-reason',
    );
  });
});
