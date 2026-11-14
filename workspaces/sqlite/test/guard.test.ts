import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-sqlite', () => import('@leyyo/vector-sqlite'));
