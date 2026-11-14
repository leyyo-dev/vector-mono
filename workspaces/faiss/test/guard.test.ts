import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-faiss', () => import('@leyyo/vector-faiss'));
