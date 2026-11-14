import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-qdrant', () => import('@leyyo/vector-qdrant'));
