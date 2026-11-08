import { afterEach, describe, expect, it } from 'vitest';
import { Container, Injectable, packageGuard } from '@leyyo/core';
import { vectors } from '@leyyo/vector';
import { FakeStore } from './fake.ts';
import { attachHere } from './fixtures/attacher.ts';

afterEach(() => {
  vectors.$testReset();
  packageGuard.$testReset('@test/attacher');
});

describe('[4.1] only the application attaches (prv.6.5, prv.6.6)', () => {
  it('[4.1.1] an attach while the container creates an instance is refused', () => {
    @Injectable()
    class Opener {
      readonly opened = FakeStore.create('in-ctor').configure({}).attach();
    }
    expect(() => new Container().get(Opener)).toThrow(
      expect.objectContaining({ code: 'leyyo.core.pool.attach-in-construction' }),
    );
  });

  it('[4.1.2] an attach from the code of another package is refused', () => {
    packageGuard.register(
      '@test/attacher',
      new URL('./fixtures/attacher.ts', import.meta.url).href,
    );
    expect(() => attachHere(FakeStore.create('from-lib').configure({}))).toThrow(
      expect.objectContaining({ code: 'leyyo.core.pool.attach-from-package' }),
    );
  });
});
