import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-postgres', () => import('@leyyo/vector-postgres'));
