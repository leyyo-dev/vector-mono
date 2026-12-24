# Use cases

The reasons behind features, written down when they were decided, so the examples, the tutorials
and the getting-started guide (Phase 6 of `todo.md` in leyyo/common-mono) can tell the story behind
each API. One section per feature: the situation, what NestJS does, what Leyyo offers, what it
brings and why it is shaped this way.

## Fourteen vector stores, one API (2026-11-07)

**Situation.** A team builds retrieval for its support articles. It starts on pgvector because
PostgreSQL is already there, a second team wants Qdrant, and a prototype runs on LanceDB in
process. Every library has its own client, its own way to create a collection, write records and
query, and its own options.

**In NestJS.** There is no official vector package. A team writes a custom provider around the
library, or uses LangChain.js, whose `VectorStore` classes cover more databases than Leyyo does
and are the better choice when the whole pipeline lives in LangChain. LangChain leaves the
lifecycle, the injection, the errors, filters (each store takes its own filter object) and the
score form (a similarity in one store, a distance in another) to each integration.

**What Leyyo offers.** Thirteen drivers and a memory store behind one base: collections
(`createCollection`, `hasCollection`, `dropCollection`), records (`upsert`, `get`, `delete`,
`count`) and similarity queries with filters (`query`), with the same setup chain, opened on
their first call (at bootstrap when eager) and closed at shutdown, and injected by name:

```ts
import { Injectable } from '@leyyo/core';
import { InjectVector, type VectorBase } from '@leyyo/vector';
import { VectorQdrant } from '@leyyo/vector-qdrant';

VectorQdrant.create('docs').configure({ url, apiKey, timeoutMs: 5_000 }).attach();

@Injectable()
class ArticleSearch {
  @InjectVector('docs')
  accessor store!: VectorBase;

  async setup(): Promise<void> {
    await this.store.createCollection('articles', {
      dimension: 1536,
      metric: 'cosine',
      fields: { lang: 'string', year: 'number' },
    });
  }

  similar(vector: number[]) {
    return this.store.query('articles', {
      vector,
      limit: 10,
      filter: [{ name: 'lang', op: 'in', values: ['en', 'tr'] }],
    }); // [{ id, distance, metadata }], the closest first
  }
}
```

**What it brings.**

- Qdrant, Chroma, PostgreSQL (pgvector), Weaviate, Redis, Pinecone, MongoDB Atlas Vector Search,
  Milvus, LanceDB, Faiss, SQLite (sqlite-vec), Couchbase 8 and Amazon S3 Vectors are swapped by
  changing one setup line.
- Names, ids and metadata are checked against the strictest store, so code written on one store
  runs on the others (collection names fit Pinecone and Weaviate, ids that are not UUIDs are kept
  for Qdrant and Weaviate).
- Whatever the base does not cover (hybrid search, sparse vectors, index options) is still at
  hand through `native`, the library's own client.

**Why it is shaped this way.** A base of its own, not on `@leyyo/sql` or `@leyyo/document`:
dimensions, metrics, similarity queries and distances differ from both (decision 2 of
`design.md`). Embeddings stay out: the vectors come from the application, or from LangChain's
embeddings through `@leyyo/vector-langchain`.

**vector-u11**

## One form of distance (2026-11-07)

**Situation.** Qdrant gives a cosine similarity (higher is closer), Chroma a squared L2 distance,
Pinecone a score, MongoDB a scaled score between 0 and 1. A threshold such as "closer than 0.2"
means something else in every store, and a switch of store silently breaks it.

**In NestJS.** Nothing; LangChain passes each store's own score through.

**What Leyyo offers.** Every driver converts what its database gives into pgvector's form: lower is
closer; `cosine` is `1 - cosine similarity`, `euclidean` the L2 distance (not its square), `dot`
the negative dot product. A driver lists the metrics it has in `metrics`; asking for another one is
the developer error `leyyo.vector.unsupported-metric`.

**What it brings.**

- A relevance threshold works the same on every store.
- The shared suite checks the distances of every metric on every driver.

**vector-u12**

## Filters in the shape of the list filters (2026-11-07)

**Situation.** "Only English and Turkish articles after 2024" is a payload filter in Qdrant, a
`where` object in Chroma, a JSON path in pgvector, a pre-filter of a search index in MongoDB and
Redis. Some stores filter only on fields indexed up front.

**In NestJS.** Each store's filter syntax is written by hand; with LangChain, each integration
takes its own filter object.

**What Leyyo offers.** A filter is a list of conditions joined with AND, with the operators of the
Leyyo list filters: `eq`, `not-eq`, `gt`, `gte`, `lt`, `lte`, `in`, `not-in`. The fields filters use
are declared in `fields` of the collection; the memory store and Redis refuse a filter on another
field with `VectorQueryError`, as the strictest stores do.

**What it brings.**

- One filter works on every driver, and the same operator names as the HTTP list filters.
- A filter that one store would ignore is refused everywhere in tests, not discovered in
  production on another store.

**Why it is shaped this way.** AND only: OR and nested conditions wait until a use needs them
(decision 4).

**vector-u13**

## One set of errors for every vector library (2026-11-07)

**Situation.** A wrong dimension is a 400 with a message in Qdrant, an exception of `pg` in
pgvector, a gRPC status in Milvus. A quota hit in Pinecone is an HTTP 429.

**In NestJS.** The library errors pass through; an exception filter per library maps them.

**What Leyyo offers.** `VectorUnavailableError` (503), `VectorAuthenticationError`,
`VectorTimeoutError` (504), `VectorQuotaError` (429), `VectorQueryError` (unknown collection,
wrong dimension, a filter it cannot run) and `VectorDatabaseError`, mapped by every driver; code
mistakes are `DeveloperError`s with `leyyo.vector.*` keys.

**What it brings.**

- One `catch` and the right HTTP status on every store.
- `timeoutMs` (5 minutes by default, `0` for none) fails a call with `VectorTimeoutError` on every
  driver, also those whose library has no timeout.

**vector-u14**

## One connection for the SQL, document or cache layer and the vectors (2026-11-07)

**Situation.** The application already talks to PostgreSQL through `@leyyo/sql-postgres`, to
MongoDB, Redis or Couchbase through their Leyyo packages. Opening a second pool to the same server
just for vectors doubles the connections and the config.

**In NestJS.** The vector code usually opens its own client; sharing the TypeORM or Mongoose
connection means reaching into it by hand.

**What Leyyo offers.** The drivers on those systems build on the Leyyo package of the system:
`VectorPostgres` on `@leyyo/sql-postgres`, `VectorMongo` on `@leyyo/document-mongodb`,
`VectorRedis` on `@leyyo/cache-redis`, `VectorCouchbase` on `@leyyo/document-couchbase`. When it
opens, a store shares an attached connection with the same parameters, or opens its own.

**What it brings.**

- One pool per server, whatever layer uses it.
- The vector store's `opened` hook names the shared connection in `sharedWith`.
- Naming the default `connectionScope: 'process'` on one side still shares the connection.

**vector-u15** vector-t223

## LangChain retrievers on any store (2026-11-07)

**Situation.** A team writes its RAG chain with LangChain, but wants the store set up, injected,
measured and mapped like the rest of the application.

**In NestJS.** LangChain's own store integrations, each with its own client and setup.

**What Leyyo offers.** `LangChainVectorStore` of `@leyyo/vector-langchain` is a LangChain
`VectorStore` over a collection of any Leyyo store:

```ts
import { OpenAIEmbeddings } from '@langchain/openai';
import { LangChainVectorStore } from '@leyyo/vector-langchain';

const store = new LangChainVectorStore(new OpenAIEmbeddings(), {
  store: 'docs',
  collection: 'articles',
});
const retriever = store.asRetriever(5);
```

**What it brings.**

- Retrievers and chains of LangChain run on all thirteen drivers and the memory store.
- The filter is a Leyyo `VectorFilter`, and the score of a match is its distance in the one form.

**Why it is shaped this way.** LangChain is an adapter over any store, not a driver (decision 6),
so one integration serves every database.

**vector-u16**

## A shared suite every driver passes, and a memory store for tests (2026-11-07)

**Situation.** Thirteen drivers drift in the details: how a missing field meets `not-in`, whether
an upsert merges metadata (Chroma does), whether cosine vectors are normalized (Qdrant does).

**In NestJS.** No contract between integrations; tests mock the client or start a server.

**What Leyyo offers.** `vectorSuite` of `@leyyo/vector-testing` checks collections, records,
every operator, the three metrics and their distances, errors and the connection on every driver.
A driver declares its `gaps` with the reason (Faiss has no filters), `settleMs` for stores that
index in the background and `isNormalizing`. `VectorMemory` is as strict as the strictest store and
runs the suite itself:

```ts
import { VectorMemory } from '@leyyo/vector';
import { vectorSuite } from '@leyyo/vector-testing';

vectorSuite(6, { attach: (name) => VectorMemory.create(name).configure({}).attach() });
```

**What it brings.**

- A service's tests run on `VectorMemory` with no container, and still fail on a dimension or a
  filter that a real store would refuse.
- Driver differences that cannot be closed are written down as gaps, not found by surprise.
- An upsert replaces the metadata on every driver, Chroma's merging upsert too; a test of the
  Chroma client fails once the client sends a `null` value again, so the driver can go back to one
  call.

**Status.** The suite passes on memory, LanceDB, Faiss, SQLite, Qdrant, Chroma, pgvector, Redis,
MongoDB Atlas Local, Milvus and Couchbase 8. Pinecone (todo [1]) and S3 Vectors (todo [3]) are
built but have not run on a real account yet; Weaviate passed on 1.33 but has not run since the
setup chain changed (todo [8]); all three are `acc`.

**vector-u17** vector-t226, vector-t227

## Health checks, metrics and hooks per store (2026-11-07, 2026-11-16)

**Situation.** Operations want each vector store on the health page and its latency in Prometheus.

**In NestJS.** A custom terminus indicator and counters per store.

**What Leyyo offers.** A non-critical health check `vector-<name>` per store (running `ping()`
once the store is open, `UP` and idle before, so readiness never waits for a store not yet used),
`vector_operations_total{connection, op, result}` and
`vector_operation_duration_seconds{connection, op}` measured in the base around every operation,
and `vectors.hook(...)` for `vector.opened` / `vector.closed`.

**What it brings.**

- Every driver is measured the same way with no code of its own.
- The labels never hold a collection, an id, a vector or a filter.

**vector-u18**

## Migrations of a vector store, one pod at a time or one job (2026-11-20)

**Situation.** Velo moves its product search to a larger embedding model: a new collection of
the new dimension, every product text embedded again into it, the old one dropped later. Three
pods start at once after the deploy.

**In NestJS.** There is no migration tool for vector stores; teams run a re-embedding script by
hand, with no record of which store has which collection.

**What Leyyo offers.** `@leyyo/vector-migrate`, on the engine of the other areas: steps in code by
version, once each, with a history in the store. Where the store can write conditionally
(PostgreSQL, SQLite, MongoDB, Couchbase, Redis) the history is a marker and `migrateLock` of
`@leyyo/lock` keeps the pods apart (a lease marker until 2026-12-02); where it
cannot (Pinecone, Qdrant, Milvus, Weaviate, Chroma, LanceDB, S3 Vectors) the migrations run only as
a task of a deploy job.

```ts
vectorMigrations.define({ connection: 'main', version: 2, name: 'products-large-model', up });
// leyyo migrate vector --qdrant   in the deploy job
```

**What it brings.**

- A costly re-embedding runs once per deploy, not once per pod.
- A store that cannot lock says so instead of running a step twice.
- A pod that does not run them reads the history at start without the lock and warns when it
  holds a step the code lacks (a pod of an older image on a newer schema; 2026-12-18,
  `VECTOR_MIGRATE_SHOULD_CHECK`).
- A store attached in a later hook of the start is migrated before it is seeded, before the
  application counts as running; one attached while it runs is warned of (2026-12-24).

**Why it is shaped this way.** As in the search area: a lease kept in another data source would
tie the store to a connection the application may not have.

**vector-u19** vector-t217, vector-t220, vector-t250, vector-t256, vector-t257

## Vector stores that open on their first call (2026-11-27)

**Situation.** One image runs web pods and worker pods. Only the workers query Qdrant; the web pods
import the same modules but never touch the store. A store opened at start would make every web
pod load the Qdrant client and connect, and a wrong or rotated API key would stop pods that never
need it.

**In NestJS.** There is no official vector module; a custom provider usually makes its client in
`onModuleInit`, so every pod that imports the module loads the library and holds a client;
deferring it means a hand-written lazy getter with its own locking, and the library is loaded by
the import anyway.

**What Leyyo offers.** A store opens on its first call: the driver loads its library with
`await import(...)` then, and concurrent first calls share one open. The config is still read and
checked at start. `eager` (`.configure({ eager: true })`, `VECTOR_{DRIVER}_EAGER`) opens a store at
bootstrap, and `VECTOR_EAGER` decides for every store of the process, either way:

```ts
import { VECTOR_QDRANT_CONFIG, VectorQdrant } from '@leyyo/vector-qdrant'; // loads no library
import { qdrant } from '@leyyo/vector-qdrant/sdk'; // the client's library, only where needed

VectorQdrant.create('docs').configure(VECTOR_QDRANT_CONFIG).attach(); // opens on its first query
// VECTOR_EAGER=true   in a deployment that wants a wrong secret to stop the start
```

**What it brings.**

- Pods that never use a store never load its SDK nor connect; their start is shorter.
- Readiness does not wait for a store not yet used: its health check is `UP` and idle.
- `VECTOR_EAGER=true` fails fast on a wrong secret or an unreachable server, where that matters
  more than a fast start; `VECTOR_EAGER=false` leaves every store, the memory one too, for its
  first call.
- A wrong config is still a failed start, opened or not.
- `connectionScope` (`process`, `request`) is in the options already, so a driver that opens a
  client per request on an edge runtime comes later without changing the API; the open on the
  first call stays as it is.

**vector-u219** test-t150, test-t158, test-t151, test-t152, vector-t216, vector-t218, vector-t221

**vector-d230** vector-t228 — `connectionScope: 'request'` on a driver that runs `process` only:
refused at attach, or at start when the options come from a config, never ignored.

**vector-e231** vector-t229 — A driver that lists `request` in its `connectionScopes` runs per
request, and a store of that scope still opens on its first call.

**vector-d232** vector-t229 — `eager` with `connectionScope: 'request'`: refused
(`leyyo.vector.eager-request`), the option at attach, or `VECTOR_EAGER=true` at start; never
ignored.

## At parity with NestJS

- **The library's own client.** `native` gives the library's client, as a hand-written provider
  would.
- **Several named stores.** Done in Nest with one injection token each; here by
  `create(name)` and `@InjectVector(name)`.

**vector-u20**
