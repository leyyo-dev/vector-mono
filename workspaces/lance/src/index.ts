import './guard.ts';

export {
  VECTOR_LANCE_CONFIG,
  VectorLanceConfig,
  type VectorLanceOptions,
} from './config/lance.config.ts';
export { VectorLanceSetup, VectorLance, type VectorLanceNative } from './lance.ts';
// The only LanceDB and Arrow of the process; applications import them from here.
export * as lancedb from '@lancedb/lancedb';
export * as arrow from 'apache-arrow';
