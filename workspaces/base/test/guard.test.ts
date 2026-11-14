import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector', () => import('@leyyo/vector'));
