import { metricFactory, testResets, type MetricCounter, type MetricHistogram } from '@leyyo/core';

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
  | 'count'
  | 'get-marker'
  | 'set-marker';

/** How an operation ended; `not-found` when `get` found none of its ids. */
export type OperationResult = 'ok' | 'not-found' | 'error';

/**
 * The Prometheus metrics of the vector stores (not the distance metrics of a collection,
 * `VectorMetric`), created through `metricFactory` of `@leyyo/core` at their first use. Nothing
 * is measured until the application plugs a metrics package into the core.
 */
export interface VectorMetrics {
  /** Counts an operation by how it ended and records how long it took. */
  measured(connection: string, op: VectorOperation, result: OperationResult, seconds: number): void;
  /** Only for tests: forgets the metrics, so they are created again at their next use. */
  $testReset(): void;
}

class VectorMetricsImpl implements VectorMetrics {
  private _operations: MetricCounter | undefined;
  private _duration: MetricHistogram | undefined;

  /** Creates the metrics through `metricFactory` of `@leyyo/core` at their first use. */
  private _create(): void {
    if (this._operations !== undefined) {
      return;
    }
    this._operations = metricFactory.createCounter({
      name: 'vector_operations_total',
      help: 'Operations of a vector store, by how they ended',
      labelNames: ['connection', 'op', 'result'],
    });
    this._duration = metricFactory.createHistogram({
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
    this._create();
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
