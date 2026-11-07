import './guard.ts';
import './literals.ts';

export {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorQueryError,
  VectorQuotaError,
  VectorUnavailableError,
  type VectorErrorClass,
} from './errors.ts';
export { VectorHost } from './host.ts';
export { InjectVector } from './inject.ts';
export {
  vectorMetrics,
  type MetricFactory,
  type OperationResult,
  type VectorMetrics,
  type VectorOperation,
} from './metrics.ts';
export {
  MemoryVectorSetup,
  MemoryVectorStore,
  type MemoryVectorCollection,
  type MemoryVectorData,
  type MemoryVectorSetupOptions,
} from './memory.ts';
export { vectors, type VectorPool, type VectorStoreClass } from './pool.ts';
export {
  VectorSetup,
  type VectorFactory,
  type VectorOptions,
  type VectorSetupOptions,
} from './setup.ts';
export {
  VectorStore,
  type VectorCollectionShape,
  type VectorCollectionSpec,
  type VectorCondition,
  type VectorFilter,
  type VectorMatch,
  type VectorMetadata,
  type VectorQuery,
  type VectorRecord,
  type VectorScalar,
  type VectorSearch,
} from './store.ts';
export { VectorFieldTypeItems, type VectorFieldType } from './vector-field-type.ts';
export { VectorFilterOpItems, type VectorFilterOp } from './vector-filter-op.ts';
export { VectorMetricItems, type VectorMetric } from './vector-metric.ts';
