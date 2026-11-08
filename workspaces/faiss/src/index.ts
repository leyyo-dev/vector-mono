import './guard.ts';

export {
  VECTOR_FAISS_CONFIG,
  VectorFaissConfig,
  type VectorFaissOptions,
} from './config/faiss.config.ts';
export { VectorFaissSetup, VectorFaiss, type FaissCollection, type FaissData } from './faiss.ts';
// The only faiss-node of the process; applications import it from here.
export { default as faiss } from 'faiss-node';
