import { describe, expect, it } from 'vitest';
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

describe('[2.1] en texts', () => {
  it('[2.1.1] every error class has a text', () => {
    const classes = [
      VectorAuthenticationError,
      VectorDatabaseError,
      VectorQueryError,
      VectorQuotaError,
      VectorTimeoutError,
      VectorUnavailableError,
    ];
    expect(keysOf('leyyo.vector.error')).toEqual(classes.map((c) => c.name).sort());
  });

  it('[2.1.2] every value of every literal has a text', () => {
    expect(keysOf('leyyo.vector.VectorMetric')).toEqual([...VectorMetricItems].sort());
    expect(keysOf('leyyo.vector.VectorFieldType')).toEqual([...VectorFieldTypeItems].sort());
    expect(keysOf('leyyo.vector.VectorFilterOp')).toEqual([...VectorFilterOpItems].sort());
  });
});
