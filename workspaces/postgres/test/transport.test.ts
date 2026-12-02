import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { sqls } from '@leyyo/sql';
import { pg } from '@leyyo/sql-postgres/sdk';
import { vectors } from '@leyyo/vector';
import { VectorPostgres } from '@leyyo/vector-postgres';

afterEach(() => {
  vectors.$testReset();
  sqls.$testReset();
  config.$testReset();
  transportPolicy.$testReset();
  vi.restoreAllMocks();
});

const OFF = { host: 'db.internal', database: 'vectors', user: 'app', password: 'p' };

describe('transport policy (common-1660)', () => {
  test('[vector-t245] the connection inherits the policy of @leyyo/sql-postgres when it opens: ssl: false off loopback is refused in production, insecure lets it through', async () => {
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    vi.spyOn(pg, 'Pool').mockImplementation(function () {
      throw new Error('no server in this test');
    });
    const refused = VectorPostgres.create('refused')
      .configure({ ...OFF, ssl: false })
      .attach();
    assert.equal(await testTool.rejectionCodeOf(refused.connect()), 'leyyo.core.transport.refused');
    const legacy = VectorPostgres.create('legacy')
      .configure({ ...OFF, ssl: false, insecure: { reason: 'legacy server on a closed network' } })
      .attach();
    await assert.rejects(legacy.connect());
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'postgres', name: 'legacy', reason: 'legacy server on a closed network' },
    ]);
  });
});
