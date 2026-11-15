import './guard.ts';

export {
  VECTOR_FAISS_CONFIG,
  VECTOR_FAISS_DEFAULT_SAVE_INTERVAL_MS,
  VectorFaissConfig,
  type VectorFaissOptions,
} from './config/faiss.config.ts';
export { VectorFaissSetup, VectorFaiss, type FaissCollection, type FaissData } from './faiss.ts';
// The only faiss-node of the process; applications import it from here.
export { default as faiss } from 'faiss-node';
