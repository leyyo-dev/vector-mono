import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/vector-migrate', () => import('@leyyo/vector-migrate'));
