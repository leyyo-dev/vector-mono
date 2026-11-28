import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-testing', () => import('@leyyo/vector-testing'));
