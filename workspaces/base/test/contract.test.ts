import { connections } from '@leyyo/core';
import {
  InjectVector,
  VectorHost,
  VectorUnavailableError,
  vectorMetrics,
  vectors,
} from '@leyyo/vector';
import { dataSourceContractSuite } from '@leyyo/test/vitest';
import { FakeStore } from './fake.ts';

// The contract of the area (the leyyo `dsr` rule), through the fake store.
dataSourceContractSuite(9, {
  area: 'vector',
  tech: 'fake',
  pool: vectors,
  // The contract opens every connection at bootstrap: eager; `lazy` tests the open on the first
  // call (dsr.3.8), vector-t216 what is the area's own.
  setup: (name) => FakeStore.create(name).configure({ eager: true }),
  bare: (name) => FakeStore.create(name),
  host: () => new VectorHost(),
  operate: (store) => store.ping(),
  unavailable: VectorUnavailableError,
  failOpen: (store, isFailing) => {
    (store as FakeStore).failOpen = isFailing
      ? new VectorUnavailableError({ connection: store.name, driver: store.tech, op: 'connect' })
      : undefined;
  },
  drop: (store, isDropped) => {
    (store as FakeStore).isDropped = isDropped;
  },
  inject: (name) => InjectVector(name),
  infra: true,
  lazy: {
    setup: (name) => FakeStore.create(name).configure({}),
    native: (store) => store.native,
    hold: (store) => {
      let release = (): void => undefined;
      (store as FakeStore).openGate = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        release();
      };
    },
  },
  reset: () => {
    connections.$testReset();
    // Forgets the metrics; they are created again at their first use.
    vectorMetrics.$testReset();
  },
});
