import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { Config, config, connections, Field, testResets, type HookSet } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  VectorConnectionScopeItems,
  VectorHost,
  VectorMemory,
  VectorSetup,
  vectors,
  type VectorConnectionScope,
  type VectorHook,
  type VectorMemoryOptions,
  type VectorSettings,
} from '@leyyo/vector';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

afterEach(async () => {
  connections.$testReset();
  vectors.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

@Config('vector.test.ScopedMemoryConfig', { prefix: 'VECTOR_SCOPED_MEMORY', onDemand: true })
class ScopedMemoryConfig implements VectorMemoryOptions {
  @Field('leyyo.core.Integer')
  timeoutMs!: number;
}

/**
 * A memory store with a config whose options ask for a client per request, as a driver that turns
 * its config's values (`toOptions`) might.
 */
class ScopedMemory extends VectorMemory {
  static scoped(name?: string): VectorSetup<ScopedMemory, VectorMemoryOptions, ScopedMemoryConfig> {
    return new VectorSetup<ScopedMemory, VectorMemoryOptions, ScopedMemoryConfig>(
      name,
      (settings, n, _library, hooks) => new ScopedMemory(n, settings, hooks),
      ScopedMemoryConfig,
    );
  }

  protected constructor(
    name: string,
    settings: VectorSettings<VectorMemoryOptions, ScopedMemoryConfig>,
    hooks: HookSet<VectorHook> | undefined,
  ) {
    super(name, settings, hooks);
  }

  protected override toOptions(values: VectorMemoryOptions): VectorMemoryOptions {
    return { timeoutMs: values.timeoutMs, connectionScope: 'request' };
  }
}

/** A memory store that opens a client per request, as an edge driver would. */
class EdgeMemory extends VectorMemory {
  static edge(name?: string): VectorSetup<EdgeMemory, VectorMemoryOptions> {
    return new VectorSetup<EdgeMemory, VectorMemoryOptions>(
      name,
      (settings, n, _library, hooks) => new EdgeMemory(n, settings, hooks),
      undefined,
    );
  }

  protected override get connectionScopes(): readonly VectorConnectionScope[] {
    return ['process', 'request'];
  }
}

describe('connection scope', () => {
  test('[vector-t228] a store runs for the process; a driver without request refuses it at attach, or at start from a config; the lazy open stays', async () => {
    config.load({ sources: [testTool.source()] });
    const main = VectorMemory.create('main').configure({}).attach();
    const given = VectorMemory.create('given')
      .configure({ connectionScope: 'process', eager: false })
      .attach();
    assert.equal(main.connectionScope, 'process');
    assert.equal(given.connectionScope, 'process');
    // The scope does not change when a store opens (dsr.3.8): read at start, opened on use.
    const host = new VectorHost();
    await host.connect();
    assert.equal(main.isConnected, true);
    assert.equal(given.isConnected, false);
    await given.ping();
    assert.equal(given.isConnected, true);
    await host.close();
    assert.equal(
      testTool.codeOf(() =>
        VectorMemory.create('edge').configure({ connectionScope: 'request' }).attach(),
      ),
      'leyyo.vector.unsupported-scope',
    );

    connections.$testReset();
    vectors.$testReset();
    config.$testReset();
    ScopedMemory.scoped().configure(ScopedMemoryConfig).attach();
    config.load({ sources: [testTool.source({ VECTOR_SCOPED_MEMORY_TIMEOUT_MS: '1000' })] });
    assert.equal(
      await testTool.rejectionCodeOf(new VectorHost().connect()),
      'leyyo.vector.unsupported-scope',
    );
  });

  test('[vector-t229] a driver that runs per request takes the request scope; every scope has a text', async () => {
    config.load({ sources: [testTool.source()] });
    const edge = EdgeMemory.edge('edge').configure({ connectionScope: 'request' }).attach();
    assert.equal(edge.connectionScope, 'request');
    const host = new VectorHost();
    await host.connect();
    assert.equal(edge.isConnected, false);
    await edge.ping();
    assert.equal(edge.isConnected, true);
    await host.close();

    // Never eager with the request scope, not even on a driver that is by default: `eager: true`
    // is refused at attach, `VECTOR_EAGER` at start.
    assert.equal(
      testTool.codeOf(() =>
        EdgeMemory.edge('eager').configure({ connectionScope: 'request', eager: true }).attach(),
      ),
      'leyyo.vector.eager-request',
    );
    connections.$testReset();
    vectors.$testReset();
    config.$testReset();
    EdgeMemory.edge('edge').configure({ connectionScope: 'request' }).attach();
    config.load({ sources: [testTool.source({ VECTOR_EAGER: 'true' }, 'env')] });
    assert.equal(
      await testTool.rejectionCodeOf(new VectorHost().connect()),
      'leyyo.vector.eager-request',
    );

    const texts = (en as Record<string, Record<string, string> | undefined>)[
      'leyyo.vector.VectorConnectionScope'
    ];
    testMatch.same(Object.keys(texts ?? {}).sort(), [...VectorConnectionScopeItems].sort());
  });
});
