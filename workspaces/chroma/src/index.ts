import './guard.ts';

export {
  VECTOR_CHROMA_CONFIG,
  VectorChromaConfig,
  type VectorChromaOptions,
} from './config/chroma.config.ts';
export { VectorChroma, VectorChromaSetup, type VectorChromaNative } from './chroma.ts';
// The only Chroma client of the process; applications import it from here.
export * as chroma from 'chromadb';
