import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-lance', () => import('@leyyo/vector-lance'));
