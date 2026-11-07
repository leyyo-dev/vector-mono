import './guard.ts';

export {
  FaissVectorSetup,
  FaissVectorStore,
  type FaissCollection,
  type FaissData,
  type FaissVectorOptions,
  type FaissVectorSetupOptions,
} from './faiss.ts';
// The only faiss-node of the process; applications import it from here.
export { default as faiss } from 'faiss-node';
