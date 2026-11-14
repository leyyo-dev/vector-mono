import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/vector-couchbase', () => import('@leyyo/vector-couchbase'));
