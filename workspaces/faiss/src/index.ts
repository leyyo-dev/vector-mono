import './leyyo/guard.ts';

export {
  VECTOR_FAISS_CONFIG,
  VECTOR_FAISS_DEFAULT_SAVE_INTERVAL_MS,
  VectorFaissConfig,
  type VectorFaissOptions,
} from './config/faiss.config.ts';
export { VectorFaissSetup, VectorFaiss, type FaissCollection, type FaissData } from './faiss.ts';
