import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-milvus', () => import('@leyyo/vector-milvus'));
