import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';
import {
  BaseError,
  config,
  type Connection,
  type ConnectionDirection,
  connections,
  DeveloperError,
  logger,
  sourceSettings,
  type SourceSettings,
  sourceHookTool,
  type HookSet,
} from '@leyyo/core';
import { VectorAuthenticationError } from './vector-authentication.error.ts';
import { VectorDatabaseError } from './vector-database.error.ts';
import { VectorQueryError } from './vector-query.error.ts';
import { VectorQuotaError } from './vector-quota.error.ts';
import { VectorTimeoutError } from './vector-timeout.error.ts';
import { VectorUnavailableError } from './vector-unavailable.error.ts';
import { vectorHooks, type VectorHook } from './hooks.ts';
import type { VectorConnectionScope } from './vector-connection-scope.ts';
import { VectorFieldTypeItems, type VectorFieldType } from './vector-field-type.ts';
import { VectorFilterOpItems, type VectorFilterOp } from './vector-filter-op.ts';
import { vectorMetrics, type VectorOperation } from './metrics.ts';
import { VectorMetricItems, type VectorMetric } from './vector-metric.ts';
import { vectorDriverTool } from './driver-tool.ts';
import { VectorConfig } from './config/vector.config.ts';
import { FQN } from './leyyo/namespace.ts';

/** One of the error classes of the package; a driver maps the errors of its library to them. */
export type VectorErrorClass =
  | typeof VectorUnavailableError
  | typeof VectorAuthenticationError
  | typeof VectorTimeoutError
  | typeof VectorQuotaError
  | typeof VectorQueryError
  | typeof VectorDatabaseError;

/** A value of a metadata field. */
export type VectorScalar = string | number | boolean;

/** The metadata of a record: field names and their values. */
export type VectorMetadata = Readonly<Record<string, VectorScalar>>;

/** A record of a collection: its id, its vector and its metadata. */
export interface VectorRecord {
  /** The id, unique in the collection. */
  readonly id: string;
  /** The vector, of the collection's dimension. */
  readonly vector: readonly number[];
  /** The metadata; `{}` when it has none. */
  readonly metadata?: VectorMetadata;
}

/** How a collection is made. */
export interface VectorCollectionSpec {
  /** The number of values in every vector. */
  readonly dimension: number;
  /** How closeness is measured; `cosine` when not given. */
  readonly metric?: VectorMetric;
  /**
   * The metadata fields filters use, with their types. Stores that index filter fields up front
   * (Redis, MongoDB, LanceDB) filter on these only; the memory store refuses any other.
   */
  readonly fields?: Readonly<Record<string, VectorFieldType>>;
}

/**
 * One condition of a filter: `{ name: 'lang', op: 'in', values: ['en', 'tr'] }`. Records without
 * the field match `not-eq` and `not-in` in some stores and not in others.
 */
export interface VectorCondition {
  /** The metadata field, one of the collection's `fields`. */
  readonly name: string;
  /** The operator. */
  readonly op: VectorFilterOp;
  /** The values: one for `eq` to `lte`, one or more for `in` and `not-in`. */
  readonly values: readonly VectorScalar[];
}

/** The conditions of a query, joined with AND. */
export type VectorFilter = readonly VectorCondition[];

/** What `query` searches for. */
export interface VectorQuery {
  /** The vector to compare with, of the collection's dimension. */
  readonly vector: readonly number[];
  /** How many records at most; 1 to 1000. */
  readonly limit: number;
  /** Only records that match every condition. */
  readonly filter?: VectorFilter;
  /** Whether the matches carry their vectors; `false` by default. */
  readonly includeVectors?: boolean;
}

/** A record `query` found, the closest first. */
export interface VectorMatch {
  /** The id of the record. */
  readonly id: string;
  /** How far it is from the query, lower is closer, in the form of the metric (`VectorMetric`). */
  readonly distance: number;
  /** The metadata of the record; `{}` when it has none. */
  readonly metadata: VectorMetadata;
  /** The vector, only when `includeVectors` was asked. */
  readonly vector?: readonly number[];
}

/** A collection spec as drivers receive it: the metric and the fields filled in. */
export interface VectorCollectionShape {
  /** The number of values in every vector. */
  readonly dimension: number;
  /** How closeness is measured. */
  readonly metric: VectorMetric;
  /** The metadata fields filters use; `{}` when none. */
  readonly fields: Readonly<Record<string, VectorFieldType>>;
}

/** A query as drivers receive it: the defaults filled in. */
export interface VectorSearch {
  /** The vector to compare with. */
  readonly vector: readonly number[];
  /** How many records at most. */
  readonly limit: number;
  /** The conditions, joined with AND; empty for none. */
  readonly filter: VectorFilter;
  /** Whether the matches carry their vectors. */
  readonly includeVectors: boolean;
}

/** The options every vector driver's options extend. */
export interface VectorOptions {
  /**
   * How long a call may take; it fails with `VectorTimeoutError` after that (opening the connection
   * with `VectorUnavailableError`); the drivers pass it to the store as its own limit where the
   * store has one (a gRPC deadline, `maxTimeMS`, `statement_timeout`, a request timeout), so the
   * store stops the work too. 5 minutes by default (`dsr.10.3`); `0` turns the limit off; a whole
   * number up to 2147483647, else connect fails with `leyyo.vector.invalid-option`.
   */
  readonly timeoutMs?: number | undefined;
  /**
   * Whether the store opens at start. Off by default (on for the memory store): a store opens on
   * its first call (an upsert, a query, a ping), so its library is loaded and its connection made
   * only then, and a wrong secret shows there. Its config is still read and checked at start.
   * `VECTOR_EAGER` wins over it.
   */
  readonly eager?: boolean | undefined;
  /**
   * How long the client of the store lives: `process` (default), one client for the process;
   * `request`, one client per request, only on a driver that runs per request
   * (`connectionScopes`), else a developer error (`leyyo.vector.unsupported-scope`). Given in code
   * only: no driver config reads it, as it follows the runtime, not the deployment.
   * It never opens at start: with `eager: true` or `VECTOR_EAGER=true` the request scope is a
   * developer error (`leyyo.vector.eager-request`).
   */
  readonly connectionScope?: VectorConnectionScope | undefined;
}

/** A connection of another repo's driver that a vector driver builds on (`dsr.5`). */
export interface VectorRoot {
  readonly name: string;
  readonly $leyyo: { options(): object; readonly library: unknown };
}

/** The name of a vector store created without one. */
export const VECTOR_DEFAULT_NAME = 'main';

/**
 * Where a store takes its settings from, given by its setup: the options themselves, or the config
 * section to read them from at bootstrap (`SourceSettings` of `@leyyo/core`).
 */
export type VectorSettings<O extends object, C extends object> = SourceSettings<O, C>;

/**
 * What only the packages of leyyo use of a store (`nam.1.6`).
 * @internal
 */
export interface VectorBaseLeyyo<O> {
  /** The options of the store, read from its config on the first call (after the load). */
  options(): O;
  /** What `.native(...)` gave the driver; `undefined` without it. */
  readonly library: unknown;
  /**
   * Whether the store opens at start: `VECTOR_EAGER`, else its own `eager`, else the default of
   * its driver (`defaultEager`). Reads its options (after the config load).
   */
  isEager(): boolean;
}

const log = logger.named(FQN.of('VectorBase'));

/**
 * The values of options as plain data, to compare them: no class, no `undefined` field and no
 * empty object, so options given in code and a config with the same values are equal.
 */
const plain = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(plain);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    const inner = plain(field);
    const isEmpty = typeof inner === 'object' && inner !== null && Object.keys(inner).length === 0;
    if (inner !== undefined && !isEmpty) {
      out[key] = inner;
    }
  }
  return out;
};

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const COLLECTION = /^[a-z][a-z0-9_]{2,44}$/;
/** The start of the names the stores keep for their own tables and collections. */
const OWN_PREFIX = 'leyyo_vector_';
const MAX_ID = 200;
const MAX_LIMIT = 1000;
/** The signal and the deadline of the call running now (`callSignal`, `callTimeLeftMs`). */
interface CallScope {
  readonly signal: AbortSignal;
  readonly deadline: number | undefined;
}

const callScope = new AsyncLocalStorage<CallScope>();

/** The limit of a call without `timeoutMs`: a ceiling that only stops a call that never ends. */
const DEFAULT_TIMEOUT_MS = 300_000;
/** The longest time `setTimeout` waits (about 24.8 days); a longer one fires at once. */
const MAX_TIMER_MS = 2_147_483_647;
/** The scopes of a driver that opens one client for the process. */
const PROCESS_SCOPE: readonly VectorConnectionScope[] = Object.freeze(['process']);
const ONE_VALUE: readonly VectorFilterOp[] = ['eq', 'not-eq', 'gt', 'gte', 'lt', 'lte'];
const NUMBER_ONLY: readonly VectorFilterOp[] = ['gt', 'gte', 'lt', 'lte'];

/** The error classes of the package; an error of them is never mapped again. */
const OWN_ERRORS: readonly VectorErrorClass[] = [
  VectorUnavailableError,
  VectorAuthenticationError,
  VectorTimeoutError,
  VectorQuotaError,
  VectorQueryError,
  VectorDatabaseError,
];

/**
 * A named connection to a vector database. Drivers extend it; it opens on its first call (at
 * bootstrap when it is eager) and the lifecycle closes it at shutdown. The base checks every
 * argument before the driver sees it.
 */
export abstract class VectorBase<
  N = unknown,
  O extends VectorOptions = VectorOptions,
  C extends object = O,
> {
  /**
   * The setup of the connection `main`, configured: `{Driver}.configure({ ... })`. The steps after
   * it (`.native(...)`, `.hook(...)`) chain; `.attach()` is optional: it builds the connection there
   * and returns it, else the connection is built when the application starts.
   */
  static configure<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    value: Parameters<S['configure']>[0],
  ): S {
    return this.create().configure(value);
  }

  /** The setup of a connection with a name, configured next: `{Driver}.named('reports').configure({ ... })`. */
  static named<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    name: string,
  ): Pick<S, 'configure'> {
    const setup = this.create(name);
    return { configure: (value) => setup.configure(value) };
  }

  /**
   * What the driver does with its store: `outbound`, it only makes calls, so it opens on its first
   * call unless it is eager, and nothing inbound may be mounted on it (a developer error at start).
   * Read by `VectorHost` to decide when the connection opens (`connections.start` of
   * `@leyyo/core`).
   */
  static direction: ConnectionDirection = 'outbound';

  /**
   * Whether a store of the driver opens at start when neither its own `eager` (option or key) nor
   * `VECTOR_EAGER` says: off, so it opens on its first call. The memory store says `true`: it loads
   * no library and opens nothing real, so its `native` reads right after the start; `eager: false`
   * still makes it open on its first call.
   */
  static defaultEager = false;

  /** The name of the connection, unique among the vector stores of the process. */
  readonly name: string;
  /** The driver, e.g. `qdrant`. */
  readonly tech: string;
  private _native: N | undefined;
  /** The preparation of the store of markers, and the client it is for. */
  private _markersReady: { readonly native: N; readonly ready: Promise<void> } | undefined;
  /** The markers of a store in the process. */
  private readonly _processMarkers = new Map<string, string>();
  /** The open in flight, so a second `connect` shares it and `close` waits for it. */
  private _connecting: Promise<void> | undefined;
  /** The close in flight; an open waits for it, so a store that writes at its close reads it back. */
  private _shutting: Promise<void> | undefined;
  private _vectorOpenedAt = 0;
  private _vectorShared: { readonly area: string; readonly name: string } | undefined;
  private readonly _vectorSettings: VectorSettings<O, C>;
  private readonly _vectorLibrary: unknown;
  private readonly _vectorHooks: HookSet<VectorHook> | undefined;
  private _vectorResolved: O | undefined;
  private _vectorLeyyo: VectorBaseLeyyo<O> | undefined;

  /**
   * Takes the driver, the name, where the settings come from, what `.native(...)` gave and the
   * connection's own hooks (`.hook(...)` of its setup). Options given in code are checked here; a
   * config when it is read.
   * @throws {DeveloperError} `leyyo.vector.invalid-name`, `leyyo.vector.unsupported-scope`,
   * `leyyo.vector.eager-request`.
   */
  protected constructor(
    tech: string,
    name: string | undefined,
    settings: VectorSettings<O, C>,
    library?: unknown,
    hooks?: HookSet<VectorHook>,
  ) {
    const given = name ?? VECTOR_DEFAULT_NAME;
    if (!NAME.test(given)) {
      throw new DeveloperError('leyyo.vector.invalid-name', 'A vector store name is kebab-case', {
        name: given,
        hint: 'A store name is part of config keys (VECTOR_{DRIVER}_{NAME}_*), labels and lookups; kebab-case keeps it one form everywhere.',
        fix: "Give the setup a kebab-case name, e.g. VectorQdrant.named('product-search').",
      });
    }
    this.tech = tech;
    this.name = given;
    this._vectorSettings = settings;
    this._vectorLibrary = library;
    this._vectorHooks = hooks;
    if ('options' in settings) {
      this._checkScope(settings.options);
    }
  }

  /**
   * The view of the store for the packages of leyyo.
   * @internal
   */
  get $leyyo(): VectorBaseLeyyo<O> {
    this._vectorLeyyo ??= {
      options: () => this.resolved(),
      library: this._vectorLibrary,
      isEager: () =>
        !this._isPerRequest(this._areaSettings()?.eager) &&
        (this._areaSettings()?.eager ??
          (this.resolved().eager ??
            (this.constructor as { defaultEager?: boolean }).defaultEager) === true),
    };
    return this._vectorLeyyo;
  }

  /** What the driver does with its store: the `static direction` of its class. */
  get direction(): ConnectionDirection {
    return (this.constructor as { direction?: ConnectionDirection }).direction ?? 'outbound';
  }

  /**
   * The options, resolved once: those given in code, or the values of the config, read after the
   * config is loaded. Drivers read them when they open.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.core.config.wrong-config`,
   * `leyyo.vector.unsupported-scope`,
   * `leyyo.vector.eager-request`.
   */
  protected resolved(): O {
    if (this._vectorResolved === undefined) {
      const read = sourceSettings.read(this._vectorSettings, { area: 'vector', name: this.name });
      const options = 'options' in read ? read.options : this.toOptions(read.config);
      this.checkLimitOption('timeoutMs', options.timeoutMs);
      if (!('options' in read)) {
        // Options in code were checked at attach; a driver may turn the config's values.
        this._checkScope(options);
      }
      this._vectorResolved = options;
    }
    return this._vectorResolved;
  }

  /**
   * Refuses a `connectionScope` the driver does not run, and `eager: true` with the request scope.
   * @throws {DeveloperError} `leyyo.vector.unsupported-scope`, `leyyo.vector.eager-request`.
   */
  private _checkScope(options: O): void {
    const scope = this._scopeOf(options);
    if (this.connectionScopes.includes(scope)) {
      if (scope === 'request' && (options as { readonly eager?: boolean }).eager === true) {
        this._refuseEagerRequest('eager: true');
      }
      return;
    }
    const driver = this.constructor.name;
    throw new DeveloperError(
      'leyyo.vector.unsupported-scope',
      `${driver} (${this.name}) does not run with the connection scope ${scope}`,
      {
        connection: this.name,
        driver: this.tech,
        scope,
        scopes: [...this.connectionScopes],
        hint: 'A client per request is for runtimes that forbid reusing a socket across requests (Cloudflare Workers); the drivers of Node.js open one client for the process.',
        fix: `Leave connectionScope out of the options of ${driver} (process), or use a driver that runs per request.`,
      },
    );
  }

  /** The `connectionScope` of the options; `process` without it. */
  private _scopeOf(options: O): VectorConnectionScope {
    return options.connectionScope ?? 'process';
  }

  /**
   * Whether the store has the request scope, so nothing opens it at start: its client opens per
   * request.
   * @throws {DeveloperError} `leyyo.vector.eager-request` when `VECTOR_EAGER` (`area`) turns it on.
   */
  private _isPerRequest(area: boolean | undefined): boolean {
    if (this._scopeOf(this.resolved()) !== 'request') {
      return false;
    }
    if (area === true) {
      this._refuseEagerRequest('VECTOR_EAGER=true');
    }
    return true;
  }

  /**
   * Refuses to open a store with the request scope at start.
   * @throws {DeveloperError} `leyyo.vector.eager-request`.
   */
  private _refuseEagerRequest(given: string): never {
    const driver = this.constructor.name;
    throw new DeveloperError(
      'leyyo.vector.eager-request',
      `${driver} (${this.name}) opens a client per request and cannot open at start (${given})`,
      {
        connection: this.name,
        driver: this.tech,
        given,
        hint: 'With connectionScope request the client opens for each request and closes after it; at start there is no request, so the store cannot be eager.',
        fix: `Leave eager out of the options of the "${this.name}" store (or set it false) and unset VECTOR_EAGER and VECTOR_<DRIVER>_EAGER, or use connectionScope process.`,
      },
    );
  }

  /**
   * Checks a time limit of the options: missing, or a whole number of milliseconds from `0` (no
   * limit or off) to `max` (2147483647 by default, the longest timer of Node: a longer one fires at
   * once). A driver checks its own limits with it when it opens.
   * @throws {DeveloperError} `leyyo.vector.invalid-option`.
   */
  protected checkLimitOption(field: string, value: number | undefined, max = MAX_TIMER_MS): void {
    if (value === undefined || (Number.isSafeInteger(value) && value >= 0 && value <= max)) {
      return;
    }
    throw new DeveloperError(
      'leyyo.vector.invalid-option',
      'A limit of a vector store is a whole number from 0 to its maximum',
      {
        connection: this.name,
        driver: this.tech,
        field,
        value,
        max,
        hint: 'A limit is a whole number of milliseconds; 0 turns it off. A negative, a fraction, NaN or Infinity cannot be honoured, and a time above 2147483647 ms would fire at once in Node.',
        fix: `Give ${field} a whole number from 0 to ${String(max)} in the options or the config, or leave it out for the default.`,
      },
    );
  }

  /**
   * The limit of one call in milliseconds (`timeoutMs`, 5 minutes by default); `undefined` when
   * `0` turns it off. A driver passes it to its store as the store's own limit (a statement
   * timeout, `maxTimeMS`, a request deadline), so the store stops the work when the call gives up.
   */
  protected get callTimeoutMs(): number | undefined {
    const timeoutMs = this.resolved().timeoutMs ?? DEFAULT_TIMEOUT_MS;
    return timeoutMs > 0 ? timeoutMs : undefined;
  }

  /**
   * Told when a call ran out of `timeoutMs`, before its caller gets the error; a driver whose
   * library never gives up on a lost connection replaces it here. Nothing by default.
   */
  protected callTimedOut?(op: string): void;

  /**
   * The abort signal of the call running now, aborted (with its `VectorTimeoutError`) when the call
   * runs out of `timeoutMs`; `undefined` outside a call or when `0` turns the limit off. A driver
   * passes it to its library wherever that takes one, so a request the caller gave up on ends on
   * the client side too. It is new for every call, so a listener the library adds never piles up.
   */
  protected get callSignal(): AbortSignal | undefined {
    const scope = callScope.getStore();
    return scope?.deadline === undefined ? undefined : scope.signal;
  }

  /**
   * The milliseconds left of the call running now (at least 1); `undefined` outside a call or
   * without a limit. A driver gives it to a library that takes a time instead of a signal.
   */
  protected get callTimeLeftMs(): number | undefined {
    const deadline = callScope.getStore()?.deadline;
    return deadline === undefined ? undefined : Math.max(1, deadline - Date.now());
  }

  /**
   * The options of a config: the config itself by default, since the config class implements the
   * options interface (`C` = `O`). A driver whose config differs (`dsr.3.5`) turns it here.
   */
  protected toOptions(values: C): O {
    return values as unknown as O;
  }

  /**
   * The attached connection of the root driver a driver built on it shares (`dsr.5.5`): of the same
   * class as `own` (the connection the driver would open), without `.native(...)`, and with the
   * same connection parameters, compared after the config is resolved. `undefined` when none
   * matches; the driver then opens `own`. `area` is the root's area (`sql`, `cache`); the hooks'
   * `opened` names the shared connection with it (`sharedWith`).
   * @throws {DeveloperError} `leyyo.vector.ambiguous-share` when several match.
   */
  protected shareOf<R extends VectorRoot>(
    own: R,
    attached: readonly R[],
    area: string,
  ): R | undefined {
    const wanted = this._parametersOf(own);
    const matches = attached.filter(
      (r) =>
        r.constructor === own.constructor &&
        r.$leyyo.library === undefined &&
        own.$leyyo.library === undefined &&
        isDeepStrictEqual(this._parametersOf(r), wanted),
    );
    if (matches.length > 1) {
      throw new DeveloperError(
        'leyyo.vector.ambiguous-share',
        'Several connections have the parameters of this vector store',
        {
          connection: this.name,
          driver: this.tech,
          connections: matches.map((r) => r.name),
          hint: 'A store built on another Leyyo package shares an attached connection with the same parameters; with several it cannot tell which one.',
          fix: `Keep one attached connection with these parameters, or give the "${this.name}" store parameters of its own (another database or user) so it opens its own connection.\nOr give it .native(...): a store with its library's own options never shares.`,
        },
      );
    }
    const shared = matches[0];
    this._vectorShared = shared === undefined ? undefined : { area, name: shared.name };
    if (shared !== undefined) {
      log.info('a vector store shares a connection', {
        store: this.name,
        driver: this.tech,
        connection: shared.name,
      });
    }
    return shared;
  }

  /**
   * The connection parameters of a root connection, as plain data (`dsr.5.5`): its options without
   * `eager`, which says when it opens, not where, and with `connectionScope` `process` taken as the
   * default it is, so a root that names it still matches one that leaves it out (sql-22).
   */
  private _parametersOf(root: VectorRoot): unknown {
    const parameters: Record<string, unknown> = { ...root.$leyyo.options() };
    delete parameters['eager'];
    if (parameters['connectionScope'] === 'process') {
      delete parameters['connectionScope'];
    }
    return plain(parameters);
  }

  /** Whether queries take a filter; a driver whose store cannot filter sets `false`. */
  readonly hasFilter: boolean = true;

  /** The metrics collections can have; a driver whose store lacks one leaves it out. */
  readonly metrics: readonly VectorMetric[] = VectorMetricItems;

  /**
   * The client of the driver's library, for what Leyyo does not offer. With `connectionScope`
   * `process` it is one object for the process; with `request` it may be the client of the
   * current request only: read it where it is used, never keep it in a field or across requests
   * (Workers refuse a socket of another request).
   * @throws {DeveloperError} `leyyo.vector.not-open` before the connection is open.
   */
  get native(): N {
    if (this._native === undefined) {
      throw new DeveloperError(
        'leyyo.vector.not-open',
        'The native client exists once the connection is open',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The library client is created when the store opens: on its first call (an upsert, a query, a ping), or at bootstrap when it is eager; before that there is none.',
          fix: `Await store.connect() before reading .native of the "${this.name}" store, read it after a first call, or open the store at start with .configure({ eager: true }) (VECTOR_EAGER=true); never read it in a constructor or at import time.\nCheck .isConnected first when it may run earlier.`,
        },
      );
    }
    return this.clientOf(this._native);
  }

  /**
   * How long the client of the store lives: `process` (default), one client opened once and shared
   * by every call until shutdown, so `native` is the same object for every call; `request`, one
   * client per request (an edge driver), so `native` belongs to the request that reads it and is
   * never kept beyond it. Read from the options, so after the config is loaded for a config source.
   */
  get connectionScope(): VectorConnectionScope {
    return this._scopeOf(this.resolved());
  }

  /**
   * The connection scopes the driver runs: `process` only; a driver that opens a client per
   * request adds `request`. Asked while the store is built, so a getter, never a field.
   */
  protected get connectionScopes(): readonly VectorConnectionScope[] {
    return PROCESS_SCOPE;
  }

  /** Whether the connection is open. */
  get isConnected(): boolean {
    return this._native !== undefined;
  }

  /**
   * Opens the connection: its first call does (an upsert, a query, a ping), or `VectorHost` at
   * bootstrap for an eager store, after the config is loaded; the driver loads its library here.
   * Does nothing when it is open; a call while an open is in flight waits for that one, so two
   * clients are never opened at once. Once open, the hooks of the pool's `hook(...)` are told (`opened`).
   * @throws {VectorUnavailableError} and the other error classes, mapped from the library's error.
   * @param signal aborts the open (the deadline of a shared first open, `CONNECTIONS_OPEN_TIMEOUT_MS`
   * of `@leyyo/core`): it fails at once, so the next call opens again, and a client that opens
   * anyway is closed.
   */
  async connect(signal?: AbortSignal): Promise<void> {
    if (this._native !== undefined) {
      return;
    }
    if (this._connecting !== undefined) {
      return this._connecting;
    }
    // A missing or wrong config is the config's error, never one of the store.
    this.resolved();
    const connecting = this._open(signal);
    this._connecting = connecting;
    try {
      await connecting;
    } finally {
      if (this._connecting === connecting) {
        this._connecting = undefined;
      }
    }
  }

  /** Opens the client, then reports it to the hooks; `connect` keeps it in flight. */
  private async _open(signal: AbortSignal | undefined): Promise<void> {
    await this._measureOperation('connect', async () => {
      try {
        // A client that opens after the timeout is closed when it arrives, never left open.
        this._native = await this._withTimeout(
          'connect',
          () => this._openAfterClose(),
          (late) => this.shut(late),
          signal,
        );
      } catch (e) {
        throw this.mapError(e, 'connect');
      }
    });
    this._vectorOpenedAt = Date.now();
    sourceHookTool.opened(vectorHooks, {
      area: 'vector',
      tech: this.tech,
      name: this.name,
      driver: this,
      settings: this._vectorSettings,
      options: this.resolved(),
      library: this._vectorLibrary,
      ...(this._vectorShared === undefined ? {} : { sharedWith: this._vectorShared }),
      own: this._vectorHooks,
    });
  }

  /** `shut` as a promise also when it throws in the call itself. */
  private async _shut(native: N): Promise<void> {
    await this.shut(native);
  }

  /** `open` once a close that runs has ended, however it ended. */
  private async _openAfterClose(): Promise<N> {
    await this._shutting?.catch(() => undefined);
    return this.open();
  }

  /**
   * Closes the connection; the lifecycle calls it at shutdown. Does nothing when it is closed. The
   * hooks are told (`closed`), also when the library fails to close it. An open still in flight is
   * waited for and its client closed, so none is left behind. A `connect` during the close opens
   * after it; a second close meanwhile waits for the first.
   * @throws {VectorDatabaseError} and the other error classes, mapped from the library's error.
   */
  async close(): Promise<void> {
    if (this._connecting !== undefined) {
      // Its failure belongs to the caller of `connect`; there is nothing to close then.
      await this._connecting.catch(() => undefined);
    }
    const native = this._native;
    if (native === undefined) {
      // Its failure belongs to the caller of the first close.
      await this._shutting?.catch(() => undefined);
      return;
    }
    this._native = undefined;
    const shutting = this._shut(native);
    this._shutting = shutting;
    try {
      await shutting;
    } catch (e) {
      throw this.mapError(e, 'close');
    } finally {
      if (this._shutting === shutting) {
        this._shutting = undefined;
      }
      sourceHookTool.closed(vectorHooks, {
        area: 'vector',
        tech: this.tech,
        name: this.name,
        openedAt: this._vectorOpenedAt,
        own: this._vectorHooks,
      });
    }
  }

  /**
   * The health check of the store: one cheap call that needs the store to answer.
   * @throws {VectorUnavailableError} when the connection is not open, and the other error classes.
   */
  ping(): Promise<void> {
    return this._measureOperation('ping', async () => {
      await this._call('ping', (n) => this.check(n));
    });
  }

  /**
   * Whether the store keeps markers (`getMarker`, `setMarkerIf`): a write it can make
   * conditionally (a matched count, a duplicate key, a CAS, one script), or the process's own
   * memory for a store in the process (memory, Faiss). Pinecone, Qdrant, Milvus, Weaviate, Chroma,
   * LanceDB and S3 Vectors have none.
   */
  get hasMarkers(): boolean {
    return (
      this.keepsMarkersInProcess ||
      (this.readMarker !== undefined && this.writeMarkerIf !== undefined)
    );
  }

  /**
   * The value of a marker: a small keyed text the driver keeps beside the collections
   * (`leyyo_vector_markers`), for leases and locks across processes (`@leyyo/vector-migrate`);
   * `undefined` when there is none. Not a vector record: it has no vector and no collection.
   * @throws {DeveloperError} `leyyo.vector.invalid-marker-key`, `leyyo.vector.no-compare-and-set`
   * for a store without markers (`hasMarkers`).
   * @throws {VectorUnavailableError} when the store is not open, and the other error classes.
   */
  getMarker(key: string): Promise<string | undefined> {
    return this._measureOperation('get-marker', async () => {
      this._checkMarkers(key);
      if (this.keepsMarkersInProcess) {
        return this._processMarkers.get(key);
      }
      return this._call('get-marker', async (n) => {
        await this._prepareMarkers(n);
        return this.readMarker?.(n, key);
      });
    });
  }

  /**
   * Writes a marker only while it holds `expected` (`undefined`: while it is missing), atomically:
   * two processes that read the same value never both write. `next` `undefined` removes it. A
   * write another process made at the same time is `false`, as a value that differs is.
   * @returns Whether it was written.
   * @throws {DeveloperError} `leyyo.vector.invalid-marker-key`, `leyyo.vector.no-compare-and-set`.
   * @throws {VectorUnavailableError} when the store is not open, and the other error classes.
   */
  setMarkerIf(
    key: string,
    expected: string | undefined,
    next: string | undefined,
  ): Promise<boolean> {
    return this._measureOperation('set-marker', async () => {
      this._checkMarkers(key);
      if (this.keepsMarkersInProcess) {
        if (this._processMarkers.get(key) !== expected) {
          return false;
        }
        if (next === undefined) {
          this._processMarkers.delete(key);
        } else {
          this._processMarkers.set(key, next);
        }
        return true;
      }
      return this._call('set-marker', async (n) => {
        await this._prepareMarkers(n);
        return (await this.writeMarkerIf?.(n, key, expected, next)) === true;
      });
    });
  }

  /**
   * Creates the store of the markers once per client; calls at the same time share the one
   * preparation, and a failed one is tried again by the next call.
   */
  private async _prepareMarkers(native: N): Promise<void> {
    if (this._markersReady?.native !== native) {
      const ready = Promise.resolve(this.prepareMarkers?.(native));
      this._markersReady = { native, ready };
      ready.catch(() => {
        if (this._markersReady?.ready === ready) {
          this._markersReady = undefined;
        }
      });
    }
    await this._markersReady.ready;
  }

  /**
   * A marker key: letters, digits and `:._-`, at most 200 characters; a store with markers.
   * @throws {DeveloperError} `leyyo.vector.invalid-marker-key`, `leyyo.vector.no-compare-and-set`.
   */
  private _checkMarkers(key: string): void {
    if (!this.hasMarkers) {
      throw new DeveloperError(
        'leyyo.vector.no-compare-and-set',
        `${this.tech} (${this.name}) cannot write a marker atomically`,
        {
          connection: this.name,
          driver: this.tech,
          hint: `${this.tech} has no conditional write, so two processes could both take the same lease.`,
          fix: 'Run what needs the lease from one process: `leyyo run vector.migrate` in a deploy job, not at the start of every pod.\nCheck .hasMarkers in code that runs on several stores.',
        },
      );
    }
    if (!/^[A-Za-z0-9:._-]{1,200}$/.test(key)) {
      throw new DeveloperError('leyyo.vector.invalid-marker-key', `Invalid marker key: ${key}`, {
        connection: this.name,
        driver: this.tech,
        key,
        hint: 'A marker key is a document id or a row key in every store, kept plain so it reads the same in each: letters, digits and :._- only.',
        fix: "Give a key such as 'lease:migrate' or 'history'.",
      });
    }
  }

  /**
   * Whether the collection exists.
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`.
   */
  hasCollection(collection: string): Promise<boolean> {
    return this._measureOperation('has-collection', async () => {
      this._assertCollection(collection);
      return this._call('has-collection', (n) => this.existsCollection(n, collection));
    });
  }

  /**
   * Creates the collection; does nothing when it exists, whatever its spec.
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`, `leyyo.vector.invalid-spec`,
   * `leyyo.vector.unsupported-metric`.
   */
  createCollection(collection: string, spec: VectorCollectionSpec): Promise<void> {
    return this._measureOperation('create-collection', async () => {
      this._assertCollection(collection);
      const shape = this._shapeOf(collection, spec);
      await this._call('create-collection', async (n) => {
        if (!(await this.existsCollection(n, collection))) {
          await this.makeCollection(n, collection, shape);
        }
      });
    });
  }

  /**
   * Drops the collection with its records; does nothing when it does not exist.
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`.
   */
  dropCollection(collection: string): Promise<void> {
    return this._measureOperation('drop-collection', async () => {
      this._assertCollection(collection);
      await this._call('drop-collection', async (n) => {
        if (await this.existsCollection(n, collection)) {
          await this.removeCollection(n, collection);
        }
      });
    });
  }

  /**
   * Writes records: a new id is added, a known one replaced with its vector and metadata. Nothing
   * for no records.
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`, `leyyo.vector.invalid-record`.
   * @throws {VectorQueryError} for an unknown collection or a vector of another dimension.
   */
  upsert(collection: string, records: readonly VectorRecord[]): Promise<void> {
    return this._measureOperation('upsert', async () => {
      this._assertCollection(collection);
      const ids = new Set<string>();
      for (const record of records) {
        this._assertRecord(record);
        if (ids.has(record.id)) {
          throw new DeveloperError('leyyo.vector.invalid-record', 'A record id is given twice', {
            id: record.id,
            hint: 'An upsert writes each record once by its id; two records of one id in one call would leave it unclear which one wins.',
            fix: 'Remove the duplicates before upsert(...), keeping the record you want, e.g. [...new Map(records.map((r) => [r.id, r])).values()].',
          });
        }
        ids.add(record.id);
      }
      if (records.length > 0) {
        await this._call('upsert', (n) => this.upsertRecords(n, collection, records));
      }
    });
  }

  /**
   * The records of the ids, with their vectors and metadata, in the order of the ids; an unknown
   * id is left out.
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`, `leyyo.vector.invalid-id`.
   */
  get(collection: string, ids: readonly string[]): Promise<VectorRecord[]> {
    return this._measureOperation(
      'get',
      async () => {
        this._assertCollection(collection);
        this._assertIds(ids);
        if (ids.length === 0) {
          return [];
        }
        const unique = [...new Set(ids)];
        const found = await this._call('get', (n) => this.fetchRecords(n, collection, unique));
        const byId = new Map(found.map((r) => [r.id, r]));
        return unique.flatMap((i) => byId.get(i) ?? []);
      },
      (records) => ids.length > 0 && records.length === 0,
    );
  }

  /**
   * Deletes the records of the ids; an unknown id is skipped.
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`, `leyyo.vector.invalid-id`.
   */
  delete(collection: string, ids: readonly string[]): Promise<void> {
    return this._measureOperation('delete', async () => {
      this._assertCollection(collection);
      this._assertIds(ids);
      if (ids.length > 0) {
        await this._call('delete', (n) => this.deleteRecords(n, collection, [...new Set(ids)]));
      }
    });
  }

  /**
   * The records closest to a vector, the closest first.
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`, `leyyo.vector.invalid-query`,
   * `leyyo.vector.no-filter` when the store cannot filter.
   * @throws {VectorQueryError} for an unknown collection or a vector of another dimension.
   */
  query(collection: string, query: VectorQuery): Promise<VectorMatch[]> {
    return this._measureOperation('query', async () => {
      this._assertCollection(collection);
      const search = this._searchOf(query);
      const matches = await this._call('query', (n) => this.searchRecords(n, collection, search));
      return matches.sort((a, b) => a.distance - b.distance).slice(0, search.limit);
    });
  }

  /**
   * The number of records of the collection.
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`.
   * @throws {VectorQueryError} for an unknown collection.
   */
  count(collection: string): Promise<number> {
    return this._measureOperation('count', async () => {
      this._assertCollection(collection);
      return this._call('count', (n) => this.countRecords(n, collection));
    });
  }

  /**
   * Turns an error of the library into an error class of the package, the original as its cause.
   * An error of the package and an error of the platform that the driver does not map (a
   * `DeveloperError`) come back as they are.
   */
  mapError(e: unknown, op = 'query'): BaseError {
    if (OWN_ERRORS.some((c) => e instanceof c)) {
      return e as BaseError;
    }
    const cls = this.errorClassOf(e);
    if (cls !== undefined) {
      return cls.from(e, { connection: this.name, driver: this.tech, op });
    }
    return e instanceof BaseError
      ? e
      : VectorDatabaseError.from(e, { connection: this.name, driver: this.tech, op });
  }

  /**
   * The client a call runs on, given the one `open` gave: itself by default. A driver whose client
   * can be replaced underneath it (a shared connection of another repo) gives the current one.
   */
  protected clientOf(native: N): N {
    return native;
  }

  /** Creates the client of the library and checks that the store answers. */
  protected abstract open(): Promise<N>;
  /** Closes the client of the library. */
  protected abstract shut(native: N): Promise<void>;
  /** One cheap call that needs the store to answer. */
  protected abstract check(native: N): Promise<void>;
  /** Whether the collection exists. */
  protected abstract existsCollection(native: N, collection: string): Promise<boolean>;
  /** Creates a collection that does not exist. */
  protected abstract makeCollection(
    native: N,
    collection: string,
    shape: VectorCollectionShape,
  ): Promise<void>;
  /** Drops a collection that exists. */
  protected abstract removeCollection(native: N, collection: string): Promise<void>;
  /** Writes records; never called with none, never with an id twice. */
  protected abstract upsertRecords(
    native: N,
    collection: string,
    records: readonly VectorRecord[],
  ): Promise<void>;
  /** The records of the ids that exist, in any order; never called with none. */
  protected abstract fetchRecords(
    native: N,
    collection: string,
    ids: readonly string[],
  ): Promise<VectorRecord[]>;
  /** Deletes the records of the ids; never called with none, never with an id twice. */
  protected abstract deleteRecords(
    native: N,
    collection: string,
    ids: readonly string[],
  ): Promise<void>;
  /** The closest records, at most `limit`, in any order; the distance in the form of the metric. */
  protected abstract searchRecords(
    native: N,
    collection: string,
    search: VectorSearch,
  ): Promise<VectorMatch[]>;
  /** The number of records of the collection. */
  protected abstract countRecords(native: N, collection: string): Promise<number>;
  /** The error class of a library error; `undefined` for `VectorDatabaseError`. */
  protected abstract errorClassOf(e: unknown): VectorErrorClass | undefined;

  /**
   * Whether the markers live in the connection's own memory: a store in the process (memory,
   * Faiss), which no other process shares.
   */
  protected readonly keepsMarkersInProcess: boolean = false;
  /**
   * Creates the store of the markers when it is missing (a table, a collection
   * `leyyo_vector_markers`); once per client, before the first marker is read or written. Optional.
   */
  protected prepareMarkers?(native: N): Promise<void>;
  /**
   * The value of a marker, `undefined` when there is none. A driver without it (and without
   * `writeMarkerIf`) has no markers: `hasMarkers` is false.
   */
  protected readMarker?(native: N, key: string): Promise<string | undefined>;
  /**
   * Writes a marker only while it holds `expected` (`undefined`: missing), atomically; `next`
   * `undefined` removes it. A write that lost to another answers `false`.
   */
  protected writeMarkerIf?(
    native: N,
    key: string,
    expected: string | undefined,
    next: string | undefined,
  ): Promise<boolean>;

  /**
   * A `VectorQueryError` of a collection that the driver finds itself (a wrong dimension, a
   * collection made by something else), with the reason and the other params.
   */
  protected queryError(
    collection: string,
    op: string,
    reason: string,
    params: Readonly<Record<string, unknown>> = {},
  ): VectorQueryError {
    return new VectorQueryError({
      ...params,
      connection: this.name,
      driver: this.tech,
      op,
      collection,
      reason,
    });
  }

  /**
   * Runs a call of the driver on the open client, within the timeout, mapping its errors.
   * @throws {VectorUnavailableError} when the connection is not open.
   * @throws {VectorTimeoutError} when the call timed out.
   */
  private async _call<T>(op: string, call: (native: N) => Promise<T>): Promise<T> {
    const native = this._native;
    if (native === undefined) {
      throw new VectorUnavailableError({ connection: this.name, driver: this.tech, op });
    }
    try {
      return await this._withTimeout(op, () => call(this.clientOf(native)));
    } catch (e) {
      throw this.mapError(e, op);
    }
  }

  /**
   * Runs an operation and measures it for `vectorMetrics`: its count by result and its duration.
   * The labels are the connection and the operation, never a collection, an id, a vector or a
   * filter. `isMissing` tells a `not-found` result apart from `ok`.
   */
  private async _measureOperation<T>(
    op: VectorOperation,
    work: () => Promise<T>,
    isMissing?: (value: T) => boolean,
  ): Promise<T> {
    // The state of an optional store: down, its operations fail at once (not the ping, which tells
    // whether it is back, nor the open of the host).
    const connection = op === 'connect' ? undefined : connections.find('vector', this.name);
    if (op !== 'ping') {
      connection?.assertUp();
    }
    const startedAt = performance.now();
    try {
      await this._ensureOpen(connection);
      const value = await work();
      const result = isMissing?.(value) === true ? 'not-found' : 'ok';
      vectorMetrics.measured(this.name, op, result, (performance.now() - startedAt) / 1000);
      connection?.report();
      return value;
    } catch (e) {
      connection?.report(e);
      vectorMetrics.measured(this.name, op, 'error', (performance.now() - startedAt) / 1000);
      throw e;
    }
  }

  /**
   * Opens a store left for its first call (`connections.start` left it idle); concurrent first
   * calls share one open. A store not known to `connections` (no host) stays as it is.
   * @throws {BaseError} what its open throws, or `VectorUnavailableError` after shutdown.
   */
  private async _ensureOpen(connection: Connection | undefined): Promise<void> {
    if (connection !== undefined && !this.isConnected) {
      await connection.ensureOpen();
    }
  }

  /** `VECTOR_EAGER`, once the config is loaded. */
  private _areaSettings(): VectorConfig | undefined {
    return config.isLoaded ? config.get(VectorConfig) : undefined;
  }

  /**
   * Runs a call, failing when it takes longer than the timeout: opening the connection with
   * `VectorUnavailableError` (there is no connection yet), any other call with `VectorTimeoutError`,
   * which leaves the connection up. A value the call still gives after the timeout goes to `late`
   * (a client to close), if given; a failure there is logged. An abort of `outer` ends the call
   * the same way, before its own timeout.
   */
  private async _withTimeout<T>(
    op: string,
    call: () => Promise<T>,
    late?: (value: T) => Promise<void>,
    outer?: AbortSignal,
  ): Promise<T> {
    if (outer?.aborted === true) {
      // Aborted before it began: nothing is opened.
      throw new VectorUnavailableError({
        connection: this.name,
        driver: this.tech,
        op,
        reason: 'aborted',
      });
    }
    const timeoutMs = this.callTimeoutMs;
    const controller = new AbortController();
    // The call runs in its scope (its signal and deadline, `callSignal`); a synchronous throw of
    // the driver is a rejection of the call, never an exception that leaves the timer behind.
    const run = (deadline: number | undefined): Promise<T> =>
      callScope.run({ signal: controller.signal, deadline }, async () => call());
    if (timeoutMs === undefined && outer === undefined) {
      return run(undefined);
    }
    let timer: NodeJS.Timeout | undefined;
    const state = { isExpired: false };
    let onAbort = (): void => undefined;
    const expired = new Promise<never>((_, reject) => {
      const giveUp = (params: Readonly<Record<string, unknown>>): void => {
        state.isExpired = true;
        const cls = op === 'connect' ? VectorUnavailableError : VectorTimeoutError;
        const error = new cls({ connection: this.name, driver: this.tech, op, ...params });
        reject(error);
        // The work the caller gave up ends too, where the library takes the signal.
        controller.abort(error);
      };
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          this.callTimedOut?.(op);
          giveUp({ timeoutMs });
        }, timeoutMs);
      }
      onAbort = (): void => {
        giveUp({ reason: 'aborted' });
      };
      outer?.addEventListener('abort', onAbort, { once: true });
    });
    const pending = run(timeoutMs === undefined ? undefined : Date.now() + timeoutMs);
    try {
      return await Promise.race([pending, expired]);
    } catch (e) {
      if (state.isExpired && late !== undefined) {
        // A call that fails late opened nothing; a client that fails to close is logged.
        pending.then(
          (value) =>
            Promise.resolve()
              .then(() => late(value))
              .catch((f: unknown) => {
                log.warn('a client that opened after the timeout failed to close', f, {
                  store: this.name,
                  driver: this.tech,
                  op,
                });
              }),
          () => undefined,
        );
      }
      throw e;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * @throws {DeveloperError} `leyyo.vector.invalid-collection`,
   * `leyyo.vector.reserved-collection`.
   */
  private _assertCollection(collection: string): void {
    if (!COLLECTION.test(collection)) {
      throw new DeveloperError(
        'leyyo.vector.invalid-collection',
        'A collection name is snake_case, 3 to 45 characters',
        {
          connection: this.name,
          driver: this.tech,
          collection,
          hint: 'A collection name becomes a table, index or collection of every store; snake_case of 3 to 45 characters fits all of them.',
          fix: "Name the collection in lowercase snake_case, a letter first, 3 to 45 characters: createCollection('product_docs', { dimension: 768 }).",
        },
      );
    }
    if (collection.startsWith(OWN_PREFIX)) {
      throw new DeveloperError(
        'leyyo.vector.reserved-collection',
        `A collection name does not start with ${OWN_PREFIX}`,
        {
          connection: this.name,
          driver: this.tech,
          collection,
          hint: `The stores keep their own data (the markers, the list of collections) under ${OWN_PREFIX}*; a call on such a name would read or drop it.`,
          fix: "Give the collection a name of its own: createCollection('product_docs', { dimension: 768 }).",
        },
      );
    }
  }

  /** @throws {DeveloperError} `leyyo.vector.invalid-spec`. */
  private _shapeOf(collection: string, spec: VectorCollectionSpec): VectorCollectionShape {
    // The reason and the advice of the case go into the message; `fix` stays one literal, so the
    // error page of the key has it.
    const invalid = (reason: string, advice: string): DeveloperError =>
      new DeveloperError(
        'leyyo.vector.invalid-spec',
        `Invalid collection spec: ${reason}. ${advice}`,
        {
          connection: this.name,
          driver: this.tech,
          collection,
          hint: 'A collection spec is checked the same way for every store, so a collection that works on one works on all.',
          fix: "Correct the spec as the message says: a positive integer dimension, a metric of VectorMetricItems (cosine when left out), and fields named with a letter followed by letters, digits or _, each of a type of VectorFieldTypeItems: createCollection('product_docs', { dimension: 768, fields: { lang: 'string' } }).",
        },
      );
    if (!Number.isInteger(spec.dimension) || spec.dimension < 1) {
      throw invalid(
        'the dimension is a positive integer',
        `Give the dimension of your embedding model, e.g. createCollection('${collection}', { dimension: 1536 }).`,
      );
    }
    const metric = spec.metric ?? 'cosine';
    if (!(VectorMetricItems as readonly string[]).includes(metric)) {
      throw invalid(
        `unknown metric ${metric}`,
        `Use one of ${VectorMetricItems.join(', ')} (VectorMetricItems), or leave metric out for cosine.`,
      );
    }
    if (!this.metrics.includes(metric)) {
      throw new DeveloperError(
        'leyyo.vector.unsupported-metric',
        'This vector store has no collections of this metric',
        {
          connection: this.name,
          driver: this.tech,
          metric,
          metrics: this.metrics,
          hint: `${this.tech} builds its collections only with the metrics in .metrics; ${metric} is not one of them.`,
          fix: `Use one of ${this.metrics.join(', ')} for the "${this.name}" store, or a store whose .metrics has ${metric}.\nCheck .metrics in code that runs on several stores.`,
        },
      );
    }
    const fields = spec.fields ?? {};
    for (const [field, type] of Object.entries(fields)) {
      if (!vectorDriverTool.isFieldName(field)) {
        throw invalid(
          `the field name ${field} is not a letter followed by letters, digits or _`,
          "Name each field of fields with a letter followed by letters, digits or _, up to 64 characters, e.g. { lang: 'string', published_at: 'number' }.",
        );
      }
      if (!(VectorFieldTypeItems as readonly string[]).includes(type)) {
        throw invalid(
          `unknown type ${type} of the field ${field}`,
          `Give the field ${field} one of the types ${VectorFieldTypeItems.join(', ')} (VectorFieldTypeItems).`,
        );
      }
    }
    return { dimension: spec.dimension, metric, fields };
  }

  /** @throws {DeveloperError} `leyyo.vector.invalid-record`. */
  private _assertRecord(record: VectorRecord): void {
    const invalid = (reason: string, fix: string): DeveloperError =>
      new DeveloperError('leyyo.vector.invalid-record', `Invalid record: ${reason}`, {
        connection: this.name,
        driver: this.tech,
        id: record.id,
        hint: 'A record is checked the same way for every store, so records that one store takes every store takes.',
        fix,
      });
    if (!this._isId(record.id)) {
      throw invalid(
        `the id is a text of 1 to ${String(MAX_ID)} characters`,
        `Give every record a text id of 1 to ${String(MAX_ID)} characters; turn a number into text with String(id).`,
      );
    }
    if (!this._isVector(record.vector)) {
      throw invalid(
        'the vector is a non-empty array of finite numbers',
        'Pass the embedding as a plain number[] (Array.from(float32Array) for a typed array) and check the model returned no NaN.',
      );
    }
    for (const [field, value] of Object.entries(record.metadata ?? {})) {
      if (!vectorDriverTool.isFieldName(field)) {
        throw invalid(
          `the field name ${field} is not a letter followed by letters, digits or _`,
          'Name each metadata field with a letter followed by letters, digits or _, up to 64 characters.',
        );
      }
      if (!this._isScalar(value)) {
        throw invalid(
          `the value of ${field} is not a text, a finite number or a boolean`,
          `Give the metadata field ${field} a text, a finite number or a boolean; leave it out when it has no value, and store a date as a number (getTime()) or an ISO text.`,
        );
      }
    }
  }

  /** @throws {DeveloperError} `leyyo.vector.invalid-id`. */
  private _assertIds(ids: readonly string[]): void {
    const wrong = ids.find((i) => !this._isId(i));
    if (wrong !== undefined) {
      throw new DeveloperError(
        'leyyo.vector.invalid-id',
        `An id is a text of 1 to ${String(MAX_ID)} characters`,
        {
          connection: this.name,
          driver: this.tech,
          id: wrong,
          hint: 'Record ids are texts of a fixed length range in every store, so get and delete take the same ids upsert wrote.',
          fix: `Pass ids as texts of 1 to ${String(MAX_ID)} characters; turn a number into text with String(id) and leave out empty ones.`,
        },
      );
    }
  }

  /** @throws {DeveloperError} `leyyo.vector.invalid-query`, `leyyo.vector.no-filter`. */
  private _searchOf(query: VectorQuery): VectorSearch {
    // The reason and the advice of the case go into the message; `fix` stays one literal, so the
    // error page of the key has it.
    const invalid = (reason: string, advice: string): DeveloperError =>
      new DeveloperError('leyyo.vector.invalid-query', `Invalid query: ${reason}. ${advice}`, {
        connection: this.name,
        driver: this.tech,
        hint: 'A query is checked the same way for every store, so a query that runs on one runs on all.',
        fix: "Correct the query as the message says: a non-empty number[] of the collection's dimension, a limit from 1 to 1000, and filter conditions on fields of the spec with an operator of VectorFilterOpItems and texts, finite numbers or booleans as values: query('articles', { vector, limit: 10 }).",
      });
    if (!this._isVector(query.vector)) {
      throw invalid(
        'the vector is a non-empty array of finite numbers',
        "Pass the query embedding as a plain number[] of the collection's dimension (Array.from(float32Array) for a typed array).",
      );
    }
    if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_LIMIT) {
      throw invalid(
        `the limit is an integer from 1 to ${String(MAX_LIMIT)}`,
        `Ask for 1 to ${String(MAX_LIMIT)} nearest records: query('articles', { vector, limit: 10 }).`,
      );
    }
    const filter = query.filter ?? [];
    if (filter.length > 0 && !this.hasFilter) {
      throw new DeveloperError('leyyo.vector.no-filter', 'This vector store cannot filter', {
        connection: this.name,
        driver: this.tech,
        hint: `${this.tech} searches by the vector only (hasFilter is false); it keeps no metadata to filter on.`,
        fix: `Query the "${this.name}" store without filter and filter the results in code (ask for a larger limit), or use a store that filters.\nCheck .hasFilter in code that runs on several stores.`,
      });
    }
    for (const condition of filter) {
      const { name, op, values } = condition;
      if (!vectorDriverTool.isFieldName(name)) {
        throw invalid(
          `the field name ${name} is not a letter followed by letters, digits or _`,
          'Filter on a field of the collection spec: a letter followed by letters, digits or _, up to 64 characters.',
        );
      }
      if (!(VectorFilterOpItems as readonly string[]).includes(op)) {
        throw invalid(
          `unknown operator ${op}`,
          `Use one of ${VectorFilterOpItems.join(', ')} (VectorFilterOpItems): { name: '${name}', op: 'eq', values: [...] }.`,
        );
      }
      if (ONE_VALUE.includes(op) ? values.length !== 1 : values.length === 0) {
        throw invalid(
          `wrong number of values for ${op} on ${name}`,
          `${ONE_VALUE.join(', ')} take exactly one value ({ name: '${name}', op: 'eq', values: [x] }); in and not-in take one or more.`,
        );
      }
      if (!values.every((v) => this._isScalar(v))) {
        throw invalid(
          `a value for ${name} is not a text, a finite number or a boolean`,
          `Give the condition on ${name} texts, finite numbers or booleans only, of the field's type in the spec.`,
        );
      }
      if (NUMBER_ONLY.includes(op) && typeof values[0] !== 'number') {
        throw invalid(
          `${op} on ${name} takes a number`,
          `Compare ${name} with a number ({ name: '${name}', op: '${op}', values: [100] }), or use eq, not-eq, in or not-in for texts and booleans.`,
        );
      }
    }
    return {
      vector: query.vector,
      limit: query.limit,
      filter,
      includeVectors: query.includeVectors ?? false,
    };
  }

  private _isId(id: unknown): boolean {
    return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID;
  }

  private _isVector(vector: unknown): boolean {
    return (
      Array.isArray(vector) &&
      vector.length > 0 &&
      vector.every((v) => typeof v === 'number' && Number.isFinite(v))
    );
  }

  private _isScalar(value: unknown): value is VectorScalar {
    return (
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    );
  }
}
