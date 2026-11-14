import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-aws', () => import('@leyyo/vector-aws'));
