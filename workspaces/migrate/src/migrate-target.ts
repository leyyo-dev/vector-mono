import { DeveloperError, tasks } from '@leyyo/core';
import {
  migrateLock,
  type MigrateHistoryRow,
  type MigrateKind,
  type MigrateSession,
  type MigrateStep,
  type MigrateTarget,
} from '@leyyo/migrate';
import type { VectorBase } from '@leyyo/vector';

/** The marker of the history, on a store with markers: a JSON object, a field per step. */
export const VECTOR_MIGRATE_HISTORY_KEY = 'leyyo-migrate:history';
/**
 * The collection of the history on a store without markers: one record (`history`, a vector of
 * two values) whose metadata `steps` holds the JSON object.
 */
export const VECTOR_MIGRATE_COLLECTION = 'leyyo_migrations';
/** The kinds of steps, as the fields of the history start. */
const KINDS: readonly MigrateKind[] = ['migration', 'seed'];

/** A step in the history. */
interface HistoryEntry {
  readonly name: string;
  readonly checksum: string | null;
  readonly appliedAt: string;
  readonly durationMs: number;
}

/** Where the history is: read with what was read, written from it. */
interface HistoryStore {
  read(): Promise<{
    readonly raw: string | undefined;
    readonly entries: Readonly<Record<string, HistoryEntry>>;
  }>;
  write(raw: string | undefined, next: string): Promise<void>;
}

/** The entries of a history text. */
function entriesOf(raw: string | undefined): Readonly<Record<string, HistoryEntry>> {
  return raw === undefined ? {} : (JSON.parse(raw) as Record<string, HistoryEntry>);
}

/**
 * The migrations of one vector store. On a store with markers (`hasMarkers`: PostgreSQL, SQLite,
 * MongoDB, Couchbase, Redis and the stores in the process) the history is a marker and the lock
 * is `migrateLock` of `@leyyo/migrate` (on `@leyyo/lock`, in the lock store the application
 * attaches), so pods may run them at start. On a store without (Pinecone, Qdrant, Milvus, Weaviate, Chroma, LanceDB, S3 Vectors)
 * nothing keeps two processes apart, so they run only from a task (`leyyo run vector.migrate`,
 * one process of a deploy job), with the history a record of the collection `leyyo_migrations`.
 * Steps are code; a store has no transaction, so a failing step may leave part of its work done
 * (and not recorded): steps are written to run again (`createCollection`, which does nothing for
 * a collection that exists; a re-embedding into a collection of its own).
 */
export class VectorMigrateTarget implements MigrateTarget<VectorBase> {
  readonly area = 'vector';
  readonly tech: string;
  readonly name: string;

  constructor(private readonly _store: VectorBase) {
    this.tech = _store.tech;
    this.name = _store.name;
  }

  /**
   * The history without the lock, read from the store as it is: its marker, or on a store without
   * markers its record of `leyyo_migrations`; an empty list while it is missing, which it never
   * creates.
   */
  async applied(): Promise<readonly MigrateHistoryRow[]> {
    if (this._store.hasMarkers) {
      return this._rowsOf((await this._markerHistory().read()).entries);
    }
    if (!(await this._store.hasCollection(VECTOR_MIGRATE_COLLECTION))) {
      return [];
    }
    return this._rowsOf((await this._recordHistory().read()).entries);
  }

  /**
   * Holds the lock of the store while `work` runs (none on a store without markers, which
   * runs only in a task), the history read from its marker or its record.
   * @throws {DeveloperError} `leyyo.vector.migrate.task-only` on a store without markers outside
   * a task; the developer error of `migrateLock` when the application attached no lock store.
   */
  async locked<T>(work: (session: MigrateSession<VectorBase>) => Promise<T>): Promise<T> {
    if (this._store.hasMarkers) {
      const store = this._markerHistory();
      return migrateLock.hold((held) => work(this._session(store, () => held.check())), {
        connection: `${this.tech}/${this.name}`,
      });
    }
    if (!tasks.isTask) {
      throw new DeveloperError(
        'leyyo.vector.migrate.task-only',
        `The migrations of ${this.tech} (${this.name}) run only from a task`,
        {
          connection: this.name,
          driver: this.tech,
          hint: `${this.tech} has no conditional write, so nothing keeps two pods that start together from running the same step; one process of a deploy job runs them instead (decided 2026-11-20).`,
          fix: `Run them with \`leyyo run vector.migrate\` (and vector.seed) in a job before the pods start, and leave VECTOR_MIGRATE_ON_START and VECTOR_SEED_ON_START off for an application on ${this.tech}.`,
        },
      );
    }
    return work(this._session(await this._collectionHistory(), () => Promise.resolve()));
  }

  /** The history as a marker of the store. */
  private _markerHistory(): HistoryStore {
    return {
      read: async () => {
        const raw = await this._store.getMarker(VECTOR_MIGRATE_HISTORY_KEY);
        return { raw, entries: entriesOf(raw) };
      },
      write: async (raw, next) => {
        // Only the holder of the lock writes the history; the compare guards all the same.
        await this._store.setMarkerIf(VECTOR_MIGRATE_HISTORY_KEY, raw, next);
      },
    };
  }

  /** The history as a record of `leyyo_migrations`, made when it is missing. */
  private async _collectionHistory(): Promise<HistoryStore> {
    await this._store.createCollection(VECTOR_MIGRATE_COLLECTION, { dimension: 2 });
    return this._recordHistory();
  }

  /** The history as the record of `leyyo_migrations`, which must exist. */
  private _recordHistory(): HistoryStore {
    return {
      read: async () => {
        const [record] = await this._store.get(VECTOR_MIGRATE_COLLECTION, ['history']);
        const steps = record?.metadata?.['steps'];
        const raw = typeof steps === 'string' ? steps : undefined;
        return { raw, entries: entriesOf(raw) };
      },
      write: async (_raw, next) => {
        await this._store.upsert(VECTOR_MIGRATE_COLLECTION, [
          { id: 'history', vector: [1, 0], metadata: { steps: next } },
        ]);
      },
    };
  }

  /** The session of the store over a history; `check` stops a step once the lock is lost. */
  private _session(history: HistoryStore, check: () => Promise<void>): MigrateSession<VectorBase> {
    return {
      applied: async () => this._rowsOf((await history.read()).entries),
      apply: async (step: MigrateStep<VectorBase>): Promise<number> => {
        // Another process may hold the lock by now: no step runs without it.
        await check();
        const startedAt = Date.now();
        await step.run?.(this._store);
        const durationMs = Date.now() - startedAt;
        const { raw, entries } = await history.read();
        const next: Record<string, HistoryEntry> = {
          ...entries,
          [`${step.kind}:${String(step.version)}`]: {
            name: step.name,
            checksum: step.checksum ?? null,
            appliedAt: new Date(startedAt).toISOString(),
            durationMs,
          },
        };
        await check();
        await history.write(raw, JSON.stringify(next));
        return durationMs;
      },
    };
  }

  /** The rows of the store from the history. */
  private _rowsOf(entries: Readonly<Record<string, HistoryEntry>>): readonly MigrateHistoryRow[] {
    return Object.entries(entries).flatMap(([field, entry]) => {
      const [kind, version] = field.split(':');
      if (!KINDS.includes(kind as MigrateKind) || version === undefined) {
        return [];
      }
      return [
        {
          kind: kind as MigrateKind,
          version: Number(version),
          name: entry.name,
          checksum: entry.checksum,
        },
      ];
    });
  }
}
