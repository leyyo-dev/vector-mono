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
  setup: (name) => FakeStore.create(name).configure({}),
  bare: (name) => FakeStore.create(name),
  host: () => new VectorHost(),
  operate: (store) => store.ping(),
  unavailable: VectorUnavailableError,
  failOpen: (store, isFailing) => {
    (store as FakeStore).failOpen = isFailing
      ? new VectorUnavailableError({ store: store.name, op: 'connect' })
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
