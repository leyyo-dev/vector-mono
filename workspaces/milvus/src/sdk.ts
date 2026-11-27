/**
 * The Milvus client the driver uses, for applications that need it: `import { milvus } from '@leyyo/vector-milvus/sdk'`. Kept
 * out of the main entry, so importing the driver loads no library; the driver loads it when a
 * store opens.
 */
export * as milvus from '@zilliz/milvus2-sdk-node';
