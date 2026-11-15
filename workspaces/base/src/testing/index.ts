// The shared tests of vector drivers (the suite needs Vitest).
export { vectorSuite, type VectorSuiteTarget } from './suite.ts';
// The memory store, here like the memory implementations of the other leyyo data sources; it is
// still exported from `@leyyo/vector` too.
export {
  VectorMemory,
  VectorMemorySetup,
  type MemoryVectorCollection,
  type MemoryVectorData,
  type VectorMemoryOptions,
} from './memory.ts';
