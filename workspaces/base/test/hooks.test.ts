import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { sourceHooks, type SourceClosed, type SourceOpened } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  type VectorHook,
  VectorMemory,
  type VectorRoot,
  vectors,
  type VectorSettings,
} from '@leyyo/vector';
import { FakeStore, FakeSetup, type FakeOptions } from './fake.ts';

/** A fake driver built on another repo's driver: it looks for a root connection to share. */
class SharingFake extends FakeStore {
  private readonly _roots: readonly VectorRoot[];

  static share(name: string, roots: readonly VectorRoot[]): FakeSetup {
    return new FakeSetup(name, (settings, n) => new SharingFake(n, settings, roots), undefined);
  }

  protected constructor(
    name: string,
    settings: VectorSettings<FakeOptions, FakeOptions>,
    roots: readonly VectorRoot[],
  ) {
    super(name, settings);
    this._roots = roots;
  }

  protected override open(): ReturnType<FakeStore['open']> {
    const own: VectorRoot = {
      name: this.name,
      $leyyo: { options: () => ({ host: 'db' }), library: undefined },
    };
    this.shareOf(own, this._roots, 'sql');
    return super.open();
  }
}

afterEach(() => {
  vectors.$testReset();
  sourceHooks.$testReset();
  vi.restoreAllMocks();
});

describe('hooks of the vector connections', () => {
  test('[vector-t58] a hook object gets opened and closed with the fields of the connection', async () => {
    const opened: SourceOpened[] = [];
    const closed: SourceClosed[] = [];
    const hook: VectorHook = {
      opened: (e) => {
        opened.push(e);
      },
      closed: (e) => {
        closed.push(e);
      },
    };
    vectors.hook(hook);
    const db = VectorMemory.create('reports').configure({}).attach();
    await db.connect();
    await testTool.flush();
    assert.equal(opened.length, 1);
    testMatch.like(opened[0], {
      area: 'vector',
      tech: 'memory',
      name: 'reports',
      given: 'options',
      hasNative: false,
    });
    assert.match(opened[0]?.driver ?? '', /VectorMemory$/);
    assert.equal(opened[0]?.sharedWith, undefined);
    assert.ok(!Number.isNaN(Date.parse(opened[0]?.openedAt ?? '')));
    assert.equal(closed.length, 0);

    await db.close();
    await testTool.flush();
    assert.equal(closed.length, 1);
    testMatch.like(closed[0], { area: 'vector', tech: 'memory', name: 'reports' });
    assert.ok((closed[0]?.openMs ?? NaN) >= 0);
    assert.ok(!Number.isNaN(Date.parse(closed[0]?.closedAt ?? '')));
  });

  test('[vector-t59] a connection that shares a root connection names it in sharedWith', async () => {
    const opened: SourceOpened[] = [];
    vectors.hook({ opened: (e) => void opened.push(e) });
    const root: VectorRoot = {
      name: 'reports',
      $leyyo: { options: () => ({ host: 'db' }), library: undefined },
    };
    const other: VectorRoot = {
      name: 'other',
      $leyyo: { options: () => ({ host: 'elsewhere' }), library: undefined },
    };
    const sharing = SharingFake.share('sharing', [other, root]).configure({}).attach();
    const alone = SharingFake.share('alone', [other]).configure({}).attach();
    await sharing.connect();
    await alone.connect();
    await testTool.flush();
    testMatch.same(opened.find((e) => e.name === 'sharing')?.sharedWith, {
      area: 'sql',
      name: 'reports',
    });
    assert.equal(opened.find((e) => e.name === 'alone')?.sharedWith, undefined);
  });
});
