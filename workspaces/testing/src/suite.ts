import { afterAll, beforeAll, describe, test as vitestTest, type TestContext } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { DeveloperError } from '@leyyo/core';
import {
  VectorQueryError,
  VectorUnavailableError,
  type VectorMatch,
  type VectorMetric,
  type VectorRecord,
  type VectorBase,
} from '@leyyo/vector';

/** What the suite runs on. */
export interface VectorSuiteTarget {
  /** Creates an attached, unopened store; the name is unique per call. */
  readonly attach: (name: string) => VectorBase;
  /**
   * How long a written record may take to show in reads and queries, for stores that index in the
   * background (Pinecone, MongoDB); the suite retries its checks until then. 0 by default.
   */
  readonly settleMs?: number;
  /**
   * Tests the target cannot pass, by the key the suite gives them (`'5.2'`), with the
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
export function vectorSuite(_file: number, target: VectorSuiteTarget): void {
  const suffix = `${String(process.pid)}_${String(Date.now())}`;
  const collection = `leyyo_suite_${suffix}`;
  const dropped = `${collection}_x`;
  let store: VectorBase;

  /** `it` with the timeout of a remote store, skipped for a gap of the target. */
  const test =
    (id: string) =>
    (title: string, run: (context: TestContext) => Promise<void>): void => {
      (target.gaps?.[id] === undefined ? vitestTest : vitestTest.skip)(title, run, TIMEOUT_MS);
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
    testMatch.same(
      actual.map((r) => [r.id, r.metadata]),
      expected.map(([id, , m]) => [id, m]),
    );
    expected.forEach(([, vector], index) => {
      const length = target.isNormalizing ? Math.hypot(...vector) : 1;
      const found = actual[index]?.vector ?? [];
      assert.equal(found.length, vector.length);
      vector.forEach((v, position) => {
        assert.ok(Math.abs((found[position] ?? NaN) - v / length) < 10 ** -5 / 2);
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
      for (const name of [
        collection,
        dropped,
        `${collection}_e`,
        `${collection}_d`,
        `${collection}_t`,
      ]) {
        await store.dropCollection(name);
      }
      await store.close();
    }
  }, TIMEOUT_MS);

  describe(`collections`, () => {
    test('1.1')(`[vector-t32] creates a collection, and again does nothing`, async () => {
      assert.equal(await store.hasCollection(collection), true);
      await store.createCollection(collection, { dimension: 4, fields: FIELDS });
      assert.equal(await store.hasCollection(collection), true);
    });

    test('1.2')(`[vector-t33] an unknown collection does not exist`, async () => {
      assert.equal(await store.hasCollection(`${collection}_missing`), false);
    });

    test('1.3')(`[vector-t34] drops a collection, and a missing one quietly`, async () => {
      await store.createCollection(dropped, { dimension: 2 });
      assert.equal(await store.hasCollection(dropped), true);
      await store.dropCollection(dropped);
      assert.equal(await store.hasCollection(dropped), false);
      await store.dropCollection(dropped);
    });
  });

  describe(`records`, () => {
    test('2.1')(`[vector-t35] writes records and counts them`, async () => {
      await store.upsert(collection, RECORDS);
      await settled(async () => {
        assert.equal(await store.count(collection), 4);
      });
    });

    test('2.2')(
      `[vector-t36] gets records in the order of the ids, skipping unknown ones`,
      async () => {
        const records = await settled(async () => {
          const found = await store.get(collection, ['b', 'missing', 'a']);
          assert.equal(found.length, 2);
          return found;
        });
        expectRecords(records, [
          ['b', [0, 1, 0, 0], { lang: 'tr', year: 2021, isDraft: true }],
          ['a', [1, 0, 0, 0], { lang: 'en', year: 2020, isDraft: false }],
        ]);
      },
    );

    test('2.3')(
      `[vector-t37] an upsert of a known id replaces the record with its metadata`,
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

    test('2.4')(`[vector-t38] deletes records, skipping unknown ids`, async () => {
      await store.delete(collection, ['e', 'missing']);
      await settled(async () => {
        testMatch.same(await store.get(collection, ['e']), []);
        assert.equal(await store.count(collection), 4);
      });
    });

    test('2.5')(`[vector-t39] a record without metadata comes back with {}`, async () => {
      await store.upsert(collection, [{ id: 'f', vector: [0, 0, 1, 1] }]);
      await settled(async () => {
        expectRecords(await store.get(collection, ['f']), [['f', [0, 0, 1, 1], {}]]);
      });
      await store.delete(collection, ['f']);
      await settled(async () => {
        assert.equal(await store.count(collection), 4);
      });
    });
  });

  describe(`query`, () => {
    test('3.1')(`[vector-t40] finds the closest records first, with their distances`, async () => {
      const matches = await settled(async () => {
        const found = await store.query(collection, { vector: PROBE, limit: 10 });
        testMatch.same(idsOf(found), ['a', 'c', 'b', 'd']);
        return found;
      });
      matches.forEach((m, index) => {
        assert.ok(Math.abs(m.distance - (DISTANCES.cosine[index] ?? NaN)) < 10 ** -4 / 2);
      });
      testMatch.same(matches[0], {
        id: 'a',
        distance: matches[0]?.distance,
        metadata: { lang: 'en', year: 2020, isDraft: false },
      });
    });

    test('3.2')(`[vector-t41] returns at most the limit, and vectors when asked`, async () => {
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

    test('3.3')(`[vector-t42] filters on texts`, async () => {
      const query = (op: 'eq' | 'not-eq' | 'in' | 'not-in', values: string[]): Promise<string[]> =>
        store
          .query(collection, { vector: PROBE, limit: 10, filter: [{ name: 'lang', op, values }] })
          .then(idsOf);
      testMatch.same(await query('eq', ['en']), ['a', 'c']);
      testMatch.same(await query('not-eq', ['en']), ['b', 'd']);
      testMatch.same(await query('in', ['tr', 'de']), ['b', 'd']);
      testMatch.same(await query('not-in', ['tr', 'de']), ['a', 'c']);
    });

    test('3.4')(`[vector-t43] filters on numbers`, async () => {
      const query = (
        op: 'eq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in',
        values: number[],
      ): Promise<string[]> =>
        store
          .query(collection, { vector: PROBE, limit: 10, filter: [{ name: 'year', op, values }] })
          .then(idsOf);
      testMatch.same(await query('eq', [2021]), ['b']);
      testMatch.same(await query('gt', [2021]), ['c', 'd']);
      testMatch.same(await query('gte', [2021]), ['c', 'b', 'd']);
      testMatch.same(await query('lt', [2021]), ['a']);
      testMatch.same(await query('lte', [2021]), ['a', 'b']);
      testMatch.same(await query('in', [2020, 2023]), ['a', 'd']);
    });

    test('3.5')(`[vector-t44] filters on booleans, and joins conditions with AND`, async () => {
      const drafts = await store.query(collection, {
        vector: PROBE,
        limit: 10,
        filter: [{ name: 'isDraft', op: 'eq', values: [true] }],
      });
      testMatch.same(idsOf(drafts), ['c', 'b']);
      const both = await store.query(collection, {
        vector: PROBE,
        limit: 10,
        filter: [
          { name: 'isDraft', op: 'eq', values: [false] },
          { name: 'year', op: 'gt', values: [2020] },
        ],
      });
      testMatch.same(idsOf(both), ['d']);
    });

    test('3.6')(
      `[vector-t262] compares texts whole: neither a word of the text nor another case matches`,
      async () => {
        const name = `${collection}_t`;
        const texts = ['acme', 'Acme', 'acme-eu', 'eu.acme.com', 'acme corp', 'a'];
        await store.createCollection(name, { dimension: 4, fields: FIELDS });
        await store.upsert(
          name,
          texts.map((lang, index) => ({
            id: `t${String(index)}`,
            vector: [1, index, 0, 0],
            metadata: { lang },
          })),
        );
        const query = async (
          op: 'eq' | 'not-eq' | 'in' | 'not-in',
          values: string[],
        ): Promise<unknown[]> => {
          const found = await store.query(name, {
            vector: PROBE,
            limit: 10,
            filter: [{ name: 'lang', op, values }],
          });
          return found.map((m) => m.metadata['lang']);
        };
        await settled(async () => {
          assert.equal(await store.count(name), texts.length);
          for (const text of texts) {
            const others = texts.filter((other) => other !== text);
            testMatch.same(await query('eq', [text]), [text]);
            testMatch.same(await query('not-eq', [text]), others);
          }
          testMatch.same(await query('in', ['acme', 'a']), ['acme', 'a']);
          testMatch.same(await query('not-in', ['acme', 'a']), texts.slice(1, -1));
        });
        await store.dropCollection(name);
      },
    );
  });

  describe(`metrics`, () => {
    for (const [index, metric] of (['euclidean', 'dot'] as const).entries()) {
      const id = `4.${String(index + 1)}`;
      test(id)(`[vector-t45] ${metric} distances`, async (context) => {
        // A store without the metric refuses it when the collection is made (`metrics`).
        context.skip(!store.metrics.includes(metric));
        const name = `${collection}_${metric[0] ?? ''}`;
        await store.createCollection(name, { dimension: 4, metric, fields: FIELDS });
        await store.upsert(name, RECORDS);
        const matches = await settled(async () => {
          const found = await store.query(name, { vector: PROBE, limit: 10 });
          testMatch.same(idsOf(found), ['a', 'c', 'b', 'd']);
          return found;
        });
        matches.forEach((m, position) => {
          assert.ok(Math.abs(m.distance - (DISTANCES[metric][position] ?? NaN)) < 10 ** -4 / 2);
        });
        await store.dropCollection(name);
      });
    }
  });

  describe(`errors`, () => {
    test('5.1')(`[vector-t46] an unknown collection is VectorQueryError`, async () => {
      const missing = `${collection}_missing`;
      await assert.rejects(store.query(missing, { vector: PROBE, limit: 1 }), VectorQueryError);
      await assert.rejects(store.upsert(missing, [{ id: 'x', vector: PROBE }]), VectorQueryError);
    });

    test('5.2')(`[vector-t47] a vector of another dimension is VectorQueryError`, async () => {
      await assert.rejects(
        store.upsert(collection, [{ id: 'x', vector: [1, 0] }]),
        VectorQueryError,
      );
      await assert.rejects(store.query(collection, { vector: [1, 0], limit: 1 }), VectorQueryError);
    });

    test('5.4')(
      `[vector-t277] an empty collection refuses a vector of another dimension, and then takes the right one`,
      async () => {
        const name = `${collection}_first`;
        await store.createCollection(name, { dimension: 4, fields: FIELDS });
        try {
          await assert.rejects(store.upsert(name, [{ id: 'x', vector: [1, 0] }]), VectorQueryError);
          await store.upsert(name, [{ id: 'x', vector: PROBE }]);
          assert.equal((await store.get(name, ['x'])).length, 1);
        } finally {
          await store.dropCollection(name);
        }
      },
    );

    test('5.3')(`[vector-t48] the error names the store and the operation`, async () => {
      const error = await store.query(`${collection}_missing`, { vector: PROBE, limit: 1 }).then(
        () => undefined,
        (e: unknown) => e,
      );
      assert.ok(error instanceof VectorQueryError);
      testMatch.like(error.params, { connection: store.name, driver: store.tech, op: 'query' });
    });
  });

  describe(`connection`, () => {
    test('6.1')(`[vector-t49] gives the native client while open, and answers ping`, async () => {
      assert.equal(store.isConnected, true);
      assert.notEqual(store.native, undefined);
      await store.ping();
    });

    test('6.2')(`[vector-t50] a closed store runs nothing and has no native client`, async () => {
      const other = target.attach(`suite-${suffix.replace('_', '-')}-closed`);
      await other.connect();
      await other.close();
      assert.equal(other.isConnected, false);
      await assert.rejects(
        other.query(collection, { vector: PROBE, limit: 1 }),
        VectorUnavailableError,
      );
      await assert.rejects(other.ping(), VectorUnavailableError);
      assert.throws(() => other.native, DeveloperError);
    });
  });

  describe(`markers`, () => {
    // The lease of a re-embedding of Velo's product texts, under a key of this run only.
    const key = (name: string): string => `suite:${suffix}:${name}`;
    /** A test of a store with markers; skipped on one without (`hasMarkers`). */
    const withMarkers =
      (id: string) =>
      (title: string, body: () => Promise<void>): void => {
        test(id)(title, async (context) => {
          if (!store.hasMarkers) {
            context.skip('the store keeps no markers');
          }
          await body();
        });
      };

    withMarkers('8.1')(
      `[vector-t51] a missing marker is written once; a second taker is refused`,
      async () => {
        const lease = key('lease-1');
        assert.equal(await store.getMarker(lease), undefined);
        assert.equal(await store.setMarkerIf(lease, undefined, 'pod-a'), true);
        assert.equal(await store.setMarkerIf(lease, undefined, 'pod-b'), false);
        assert.equal(await store.getMarker(lease), 'pod-a');
        assert.equal(await store.setMarkerIf(lease, 'pod-a', undefined), true);
      },
    );

    withMarkers('8.2')(
      `[vector-t52] a marker is written from the value read; a stale value is refused`,
      async () => {
        const lease = key('lease-2');
        await store.setMarkerIf(lease, undefined, 'pod-a|100');
        assert.equal(await store.setMarkerIf(lease, 'pod-a|100', 'pod-b|200'), true);
        assert.equal(await store.setMarkerIf(lease, 'pod-a|100', 'pod-c|300'), false);
        assert.equal(await store.getMarker(lease), 'pod-b|200');
        assert.equal(await store.setMarkerIf(lease, 'pod-b|200', undefined), true);
      },
    );

    withMarkers('8.3')(
      `[vector-t53] a marker is removed only while it holds the value`,
      async () => {
        const lease = key('lease-3');
        await store.setMarkerIf(lease, undefined, 'pod-a');
        assert.equal(await store.setMarkerIf(lease, 'pod-b', undefined), false);
        assert.equal(await store.getMarker(lease), 'pod-a');
        assert.equal(await store.setMarkerIf(lease, 'pod-a', undefined), true);
        assert.equal(await store.getMarker(lease), undefined);
        assert.equal(await store.setMarkerIf(lease, 'pod-a', undefined), false);
        assert.equal(await store.setMarkerIf(lease, undefined, 'pod-c'), true);
        assert.equal(await store.getMarker(lease), 'pod-c');
        await store.setMarkerIf(lease, 'pod-c', undefined);
      },
    );

    withMarkers('8.4')(`[vector-t54] of many takers at once, one wins`, async () => {
      const lease = key('lease-4');
      const won = await Promise.all(
        ['pod-a', 'pod-b', 'pod-c', 'pod-d'].map((pod) => store.setMarkerIf(lease, undefined, pod)),
      );
      assert.equal(won.filter((w) => w).length, 1);
      const holder = await store.getMarker(lease);
      assert.ok(holder !== undefined);
      await store.setMarkerIf(lease, holder, undefined);
    });

    test('8.5')(
      `[vector-t55] a key that is no plain text, or a store without markers, is a developer error`,
      async () => {
        await assert.rejects(
          store.getMarker('lease 1'),
          (e: unknown) =>
            e instanceof DeveloperError &&
            e.code ===
              (store.hasMarkers
                ? 'leyyo.vector.invalid-marker-key'
                : 'leyyo.vector.no-compare-and-set'),
        );
      },
    );
  });
}
