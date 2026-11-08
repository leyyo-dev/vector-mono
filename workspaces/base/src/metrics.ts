import { testResets } from '@leyyo/core';

/** A counter of `@leyyo/app-infra`, as far as the vector base uses it. */
interface MetricCounter {
  inc(labels: Readonly<Record<string, string>>, value?: number): void;
}

/** A histogram of `@leyyo/app-infra`, as far as the vector base uses it. */
interface MetricHistogram {
  observe(labels: Readonly<Record<string, string>>, value: number): void;
}

/** The part of `metrics` of `@leyyo/app-infra` the vector base needs. */
export interface MetricFactory {
  createCounter(config: {
    name: string;
    help: string;
    labelNames: readonly string[];
  }): MetricCounter;
  createHistogram(config: {
    name: string;
    help: string;
    labelNames: readonly string[];
  }): MetricHistogram;
}

/** An operation of a vector store that is measured. */
export type VectorOperation =
  | 'connect'
  | 'ping'
  | 'has-collection'
  | 'create-collection'
  | 'drop-collection'
  | 'upsert'
  | 'get'
  | 'delete'
  | 'query'
  | 'count';

/** How an operation ended; `not-found` when `get` found none of its ids. */
export type OperationResult = 'ok' | 'not-found' | 'error';

/**
 * The Prometheus metrics of the vector stores (not the distance metrics of a collection,
 * `VectorMetric`). Nothing is measured until the host
 * attaches them, which it does only when the application has imported `@leyyo/app-infra`.
 */
export interface VectorMetrics {
  /** Creates the metrics once; later calls do nothing. */
  attach(factory: MetricFactory): void;
  /** Counts an operation by how it ended and records how long it took. */
  measured(connection: string, op: VectorOperation, result: OperationResult, seconds: number): void;
  /** Only for tests: forgets the metrics, so another factory can be attached. */
  $testReset(): void;
}

class VectorMetricsImpl implements VectorMetrics {
  private _operations: MetricCounter | undefined;
  private _duration: MetricHistogram | undefined;

  attach(factory: MetricFactory): void {
    if (this._operations !== undefined) {
      return;
    }
    this._operations = factory.createCounter({
      name: 'vector_operations_total',
      help: 'Operations of a vector store, by how they ended',
      labelNames: ['connection', 'op', 'result'],
    });
    this._duration = factory.createHistogram({
      name: 'vector_operation_duration_seconds',
      help: 'How long an operation of a vector store took',
      labelNames: ['connection', 'op'],
    });
  }

  measured(
    connection: string,
    op: VectorOperation,
    result: OperationResult,
    seconds: number,
  ): void {
    this._operations?.inc({ connection, op, result });
    this._duration?.observe({ connection, op }, seconds);
  }

  $testReset(): void {
    this._operations = undefined;
    this._duration = undefined;
  }
}

/** The metrics of the vector stores of the process. */
export const vectorMetrics: VectorMetrics = new VectorMetricsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.vector.metrics', () => {
  vectorMetrics.$testReset();
});
