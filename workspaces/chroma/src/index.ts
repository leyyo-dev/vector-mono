import './guard.ts';

export { ChromaVectorSetup, ChromaVectorStore, type ChromaVectorSetupOptions } from './chroma.ts';
// The only Chroma client of the process; applications import it from here.
export * as chroma from 'chromadb';
