import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-weaviate', () => import('@leyyo/vector-weaviate'));
