import { describe, test } from 'vitest';
import { testMatch } from '@leyyo/core/testing';
import {
  VectorAuthenticationError,
  VectorDatabaseError,
  VectorFieldTypeItems,
  VectorFilterOpItems,
  VectorMetricItems,
  VectorQueryError,
  VectorQuotaError,
  VectorTimeoutError,
  VectorUnavailableError,
} from '@leyyo/vector';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

// Every exported literal and error class has its en texts (the leyyo `txt` rule).
const texts = en as Record<string, Record<string, string> | undefined>;

/** The keys of the texts of a root key, sorted. */
function keysOf(key: string): string[] {
  return Object.keys(texts[key] ?? {}).sort();
}

describe('en texts', () => {
  test('[vector-t94] every error class has a text', () => {
    const classes = [
      VectorAuthenticationError,
      VectorDatabaseError,
      VectorQueryError,
      VectorQuotaError,
      VectorTimeoutError,
      VectorUnavailableError,
    ];
    testMatch.same(keysOf('leyyo.vector.error'), classes.map((c) => c.name).sort());
  });

  test('[vector-t95] every value of every literal has a text', () => {
    testMatch.same(keysOf('leyyo.vector.VectorMetric'), [...VectorMetricItems].sort());
    testMatch.same(keysOf('leyyo.vector.VectorFieldType'), [...VectorFieldTypeItems].sort());
    testMatch.same(keysOf('leyyo.vector.VectorFilterOp'), [...VectorFilterOpItems].sort());
  });
});
