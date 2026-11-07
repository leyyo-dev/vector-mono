import './guard.ts';

export { MilvusVectorSetup, MilvusVectorStore, type MilvusVectorSetupOptions } from './milvus.ts';
// The only Milvus client of the process; applications import it from here.
export * as milvus from '@zilliz/milvus2-sdk-node';
