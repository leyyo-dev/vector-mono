import '@leyyo/app-infra';
import { health, metrics, MetricsService } from '@leyyo/app-infra';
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
  health,
  inject: (name) => InjectVector(name),
  metrics: {
    service: () => new MetricsService(),
    attach: (service) => {
      vectorMetrics.attach(service);
    },
    render: (service) => service.render(),
  },
  reset: () => {
    connections.$testReset();
    health.$testReset();
    // The host attaches the metrics to infra's shared service, which keeps their names.
    metrics.registry.clear();
    vectorMetrics.$testReset();
  },
});
