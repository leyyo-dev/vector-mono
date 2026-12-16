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
  // The contract opens every connection at bootstrap: eager, as before stores opened on their first
  // call (broker-308); the lazy open is covered by vector-t215 and the tests after it.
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
  reset: () => {
    connections.$testReset();
    // Forgets the metrics; they are created again at their first use.
    vectorMetrics.$testReset();
  },
});
