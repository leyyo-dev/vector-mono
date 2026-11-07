import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { DeveloperError } from '@leyyo/core';
import {
  VectorQueryError,
  VectorUnavailableError,
  type VectorMatch,
  type VectorMetric,
  type VectorRecord,
  type VectorStore,
} from '@leyyo/vector';

/** What the suite runs on. */
export interface VectorSuiteTarget {
  /** Creates an attached, unopened store; the name is unique per call. */
  readonly attach: (name: string) => VectorStore;
  /**
   * How long a written record may take to show in reads and queries, for stores that index in the
   * background (Pinecone, MongoDB); the suite retries its checks until then. 0 by default.
   */
  readonly settleMs?: number;
  /**
   * Tests the target cannot pass, by their id within the file (`'5.2'` for `[2.5.2]`), with the
   * reason. They are skipped.
   */
  readonly gaps?: Readonly<Record<string, string>>;
  /** Whether the store keeps the vectors of a `cosine` collection at unit length (Qdrant). */
  readonly isNormalizing?: boolean;
}

/** The records of the suite; a query for `[1, 0, 0, 0]` finds them in this order with every metric. */
const RECORDS: readonly VectorRecord[] = [
  { id: 'a', vector: [1, 0, 0, 0], metadata: { lang: 'en', year: 2020, isDraft: false } },
  { id: 'c', vector: [0.5, 0.5, 0, 0], metadata: { lang: 'en', year: 2022, isDraft: true } },
  { id: 'b', vector: [0, 1, 0, 0], metadata: { lang: 'tr', year: 2021, isDraft: true } },
  { id: 'd', vector: [-1, 0, 0, 0], metadata: { lang: 'de', year: 2023, isDraft: false } },
];

/** The distances of `RECORDS` from `[1, 0, 0, 0]`, by metric. */
const DISTANCES: Readonly<Record<VectorMetric, readonly number[]>> = {
  cosine: [0, 1 - Math.SQRT1_2, 1, 2],
  euclidean: [0, Math.SQRT1_2, Math.SQRT2, 2],
  dot: [-1, -0.5, 0, 1],
};

const FIELDS = { lang: 'string', year: 'number', isDraft: 'boolean' } as const;
const PROBE = [1, 0, 0, 0];

/** How long a test or a hook of the suite may take; remote stores create collections slowly. */
const TIMEOUT_MS = 120_000;

/**
 * The behaviour every vector driver must have: `vectorSuite(2, { attach })`. The suite opens the
 * store, works on collections of its own, drops them and closes the store at the end.
 */
export function vectorSuite(file: number, target: VectorSuiteTarget): void {
  const n = String(file);
  const suffix = `${String(process.pid)}_${String(Date.now())}`;
  const collection = `leyyo_suite_${suffix}`;
  const dropped = `${collection}_x`;
  let store: VectorStore;

  /** `it` with the timeout of a remote store, skipped for a gap of the target. */
  const test =
    (id: string) =>
    (title: string, run: (context: TestContext) => Promise<void>): void => {
      (target.gaps?.[id] === undefined ? it : it.skip)(title, run, TIMEOUT_MS);
    };

  /** Runs a check until it passes or `settleMs` is over. */
  const settled = async <T>(check: () => Promise<T>): Promise<T> => {
    const until = Date.now() + (target.settleMs ?? 0);
    for (;;) {
      try {
        return await check();
      } catch (e) {
        if (Date.now() >= until) {
          throw e;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  };

  /** The ids of matches. */
  const idsOf = (matches: readonly VectorMatch[]): string[] => matches.map((m) => m.id);

  /**
   * Checks records or matches against `[id, vector, metadata]`, the vectors to 5 digits (stores
   * keep 32-bit floats) and at unit length for a normalizing store.
   */
  const expectRecords = (
    actual: readonly { id: string; vector?: readonly number[]; metadata?: object }[],
    expected: readonly [string, number[], object][],
  ): void => {
    expect(actual.map((r) => [r.id, r.metadata])).toEqual(expected.map(([id, , m]) => [id, m]));
    expected.forEach(([, vector], index) => {
      const length = target.isNormalizing ? Math.hypot(...vector) : 1;
      const found = actual[index]?.vector ?? [];
      expect(found).toHaveLength(vector.length);
      vector.forEach((v, position) => {
        expect(found[position]).toBeCloseTo(v / length, 5);
      });
    });
  };

  beforeAll(async () => {
    store = target.attach(`suite-${suffix.replace('_', '-')}`);
    await store.connect();
    await store.createCollection(collection, { dimension: 4, metric: 'cosine', fields: FIELDS });
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (store.isConnected) {
      for (const name of [collection, dropped, `${collection}_e`, `${collection}_d`]) {
        await store.dropCollection(name);
      }
      await store.close();
    }
  }, TIMEOUT_MS);

  describe(`[${n}.1] collections`, () => {
    test('1.1')(`[${n}.1.1] creates a collection, and again does nothing`, async () => {
      expect(await store.hasCollection(collection)).toBe(true);
      await store.createCollection(collection, { dimension: 4, fields: FIELDS });
      expect(await store.hasCollection(collection)).toBe(true);
    });

    test('1.2')(`[${n}.1.2] an unknown collection does not exist`, async () => {
      expect(await store.hasCollection(`${collection}_missing`)).toBe(false);
    });

    test('1.3')(`[${n}.1.3] drops a collection, and a missing one quietly`, async () => {
      await store.createCollection(dropped, { dimension: 2 });
      expect(await store.hasCollection(dropped)).toBe(true);
      await store.dropCollection(dropped);
      expect(await store.hasCollection(dropped)).toBe(false);
      await store.dropCollection(dropped);
    });
  });

  describe(`[${n}.2] records`, () => {
    test('2.1')(`[${n}.2.1] writes records and counts them`, async () => {
      await store.upsert(collection, RECORDS);
      await settled(async () => {
        expect(await store.count(collection)).toBe(4);
      });
    });

    test('2.2')(
      `[${n}.2.2] gets records in the order of the ids, skipping unknown ones`,
      async () => {
        const records = await settled(async () => {
          const found = await store.get(collection, ['b', 'missing', 'a']);
          expect(found).toHaveLength(2);
          return found;
        });
        expectRecords(records, [
          ['b', [0, 1, 0, 0], { lang: 'tr', year: 2021, isDraft: true }],
          ['a', [1, 0, 0, 0], { lang: 'en', year: 2020, isDraft: false }],
        ]);
      },
    );

    test('2.3')(
      `[${n}.2.3] an upsert of a known id replaces the record with its metadata`,
      async () => {
        await store.upsert(collection, [
          { id: 'e', vector: [0, 0, 1, 0], metadata: { lang: 'fr', year: 2019, isDraft: true } },
        ]);
        await store.upsert(collection, [
          { id: 'e', vector: [0, 0, 0, 1], metadata: { lang: 'it' } },
        ]);
        await settled(async () => {
          expectRecords(await store.get(collection, ['e']), [['e', [0, 0, 0, 1], { lang: 'it' }]]);
        });
      },
    );

    test('2.4')(`[${n}.2.4] deletes records, skipping unknown ids`, async () => {
      await store.delete(collection, ['e', 'missing']);
      await settled(async () => {
        expect(await store.get(collection, ['e'])).toEqual([]);
        expect(await store.count(collection)).toBe(4);
      });
    });

    test('2.5')(`[${n}.2.5] a record without metadata comes back with {}`, async () => {
      await store.upsert(collection, [{ id: 'f', vector: [0, 0, 1, 1] }]);
      await settled(async () => {
        expectRecords(await store.get(collection, ['f']), [['f', [0, 0, 1, 1], {}]]);
      });
      await store.delete(collection, ['f']);
      await settled(async () => {
        expect(await store.count(collection)).toBe(4);
      });
    });
  });

  describe(`[${n}.3] query`, () => {
    test('3.1')(`[${n}.3.1] finds the closest records first, with their distances`, async () => {
      const matches = await settled(async () => {
        const found = await store.query(collection, { vector: PROBE, limit: 10 });
        expect(idsOf(found)).toEqual(['a', 'c', 'b', 'd']);
        return found;
      });
      matches.forEach((m, index) => {
        expect(m.distance).toBeCloseTo(DISTANCES.cosine[index] ?? NaN, 4);
      });
      expect(matches[0]).toEqual({
        id: 'a',
        distance: matches[0]?.distance,
        metadata: { lang: 'en', year: 2020, isDraft: false },
      });
    });

    test('3.2')(`[${n}.3.2] returns at most the limit, and vectors when asked`, async () => {
      const matches = await store.query(collection, {
        vector: PROBE,
        limit: 2,
        includeVectors: true,
      });
      expectRecords(matches, [
        ['a', [1, 0, 0, 0], { lang: 'en', year: 2020, isDraft: false }],
        ['c', [0.5, 0.5, 0, 0], { lang: 'en', year: 2022, isDraft: true }],
      ]);
    });

    test('3.3')(`[${n}.3.3] filters on texts`, async () => {
      const query = (op: 'eq' | 'not-eq' | 'in' | 'not-in', values: string[]): Promise<string[]> =>
        store
          .query(collection, { vector: PROBE, limit: 10, filter: [{ name: 'lang', op, values }] })
          .then(idsOf);
      expect(await query('eq', ['en'])).toEqual(['a', 'c']);
      expect(await query('not-eq', ['en'])).toEqual(['b', 'd']);
      expect(await query('in', ['tr', 'de'])).toEqual(['b', 'd']);
      expect(await query('not-in', ['tr', 'de'])).toEqual(['a', 'c']);
    });

    test('3.4')(`[${n}.3.4] filters on numbers`, async () => {
      const query = (
        op: 'eq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in',
        values: number[],
      ): Promise<string[]> =>
        store
          .query(collection, { vector: PROBE, limit: 10, filter: [{ name: 'year', op, values }] })
          .then(idsOf);
      expect(await query('eq', [2021])).toEqual(['b']);
      expect(await query('gt', [2021])).toEqual(['c', 'd']);
      expect(await query('gte', [2021])).toEqual(['c', 'b', 'd']);
      expect(await query('lt', [2021])).toEqual(['a']);
      expect(await query('lte', [2021])).toEqual(['a', 'b']);
      expect(await query('in', [2020, 2023])).toEqual(['a', 'd']);
    });

    test('3.5')(`[${n}.3.5] filters on booleans, and joins conditions with AND`, async () => {
      const drafts = await store.query(collection, {
        vector: PROBE,
        limit: 10,
        filter: [{ name: 'isDraft', op: 'eq', values: [true] }],
      });
      expect(idsOf(drafts)).toEqual(['c', 'b']);
      const both = await store.query(collection, {
        vector: PROBE,
        limit: 10,
        filter: [
          { name: 'isDraft', op: 'eq', values: [false] },
          { name: 'year', op: 'gt', values: [2020] },
        ],
      });
      expect(idsOf(both)).toEqual(['d']);
    });
  });

  describe(`[${n}.4] metrics`, () => {
    for (const [index, metric] of (['euclidean', 'dot'] as const).entries()) {
      const id = `4.${String(index + 1)}`;
      test(id)(`[${n}.${id}] ${metric} distances`, async (context) => {
        // A store without the metric refuses it when the collection is made (`metrics`).
        context.skip(!store.metrics.includes(metric));
        const name = `${collection}_${metric[0] ?? ''}`;
        await store.createCollection(name, { dimension: 4, metric, fields: FIELDS });
        await store.upsert(name, RECORDS);
        const matches = await settled(async () => {
          const found = await store.query(name, { vector: PROBE, limit: 10 });
          expect(idsOf(found)).toEqual(['a', 'c', 'b', 'd']);
          return found;
        });
        matches.forEach((m, position) => {
          expect(m.distance).toBeCloseTo(DISTANCES[metric][position] ?? NaN, 4);
        });
        await store.dropCollection(name);
      });
    }
  });

  describe(`[${n}.5] errors`, () => {
    test('5.1')(`[${n}.5.1] an unknown collection is VectorQueryError`, async () => {
      const missing = `${collection}_missing`;
      await expect(store.query(missing, { vector: PROBE, limit: 1 })).rejects.toThrow(
        VectorQueryError,
      );
      await expect(store.upsert(missing, [{ id: 'x', vector: PROBE }])).rejects.toThrow(
        VectorQueryError,
      );
    });

    test('5.2')(`[${n}.5.2] a vector of another dimension is VectorQueryError`, async () => {
      await expect(store.upsert(collection, [{ id: 'x', vector: [1, 0] }])).rejects.toThrow(
        VectorQueryError,
      );
      await expect(store.query(collection, { vector: [1, 0], limit: 1 })).rejects.toThrow(
        VectorQueryError,
      );
    });

    test('5.3')(`[${n}.5.3] the error names the store and the operation`, async () => {
      const error = await store.query(`${collection}_missing`, { vector: PROBE, limit: 1 }).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(VectorQueryError);
      expect((error as VectorQueryError).params).toMatchObject({ store: store.name, op: 'query' });
    });
  });

  describe(`[${n}.6] connection`, () => {
    test('6.1')(`[${n}.6.1] gives the native client while open, and answers ping`, async () => {
      expect(store.isConnected).toBe(true);
      expect(store.native).toBeDefined();
      await store.ping();
    });

    test('6.2')(`[${n}.6.2] a closed store runs nothing and has no native client`, async () => {
      const other = target.attach(`suite-${suffix.replace('_', '-')}-closed`);
      await other.connect();
      await other.close();
      expect(other.isConnected).toBe(false);
      await expect(other.query(collection, { vector: PROBE, limit: 1 })).rejects.toThrow(
        VectorUnavailableError,
      );
      await expect(other.ping()).rejects.toThrow(VectorUnavailableError);
      expect(() => other.native).toThrow(DeveloperError);
    });
  });
}
