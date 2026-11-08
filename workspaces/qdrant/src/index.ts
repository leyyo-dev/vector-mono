import './guard.ts';

export {
  VECTOR_QDRANT_CONFIG,
  VectorQdrantConfig,
  type VectorQdrantOptions,
} from './config/qdrant.config.ts';
export { VectorQdrant, VectorQdrantSetup, type VectorQdrantNative } from './qdrant.ts';
// The only Qdrant client of the process; applications import it from here.
export * as qdrant from '@qdrant/js-client-rest';
