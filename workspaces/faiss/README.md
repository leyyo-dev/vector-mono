<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                ░██
                                ░██
░██    ░██ ░███████  ░███████░████████░███████ ░██░████
░██    ░██░██    ░██░██    ░██  ░██  ░██    ░██░███
 ░██  ░██ ░█████████░██         ░██  ░██    ░██░██
  ░██░██  ░██       ░██    ░██  ░██  ░██    ░██░██
   ░███    ░███████  ░███████    ░████░███████ ░██

    ░████         ░██
   ░██
░████████░██████  ░██ ░███████░███████
   ░██        ░██ ░██░██     ░██
   ░██   ░███████ ░██ ░███████░███████
   ░██  ░██   ░██ ░██       ░██     ░██
   ░██   ░█████░██░██ ░███████░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 faiss
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, no stability promise yet.

# @leyyo/vector-faiss

The Faiss driver of `@leyyo/vector`, in the process, on `faiss-node`. Applications import Faiss from
its `/sdk` entry (`import { faiss } from '@leyyo/vector-faiss/sdk'`) and never install it
themselves; the main entry exports no library, so importing the driver loads none.

```ts
import { VECTOR_FAISS_CONFIG, VectorFaiss } from '@leyyo/vector-faiss';

VectorFaiss.configure(VECTOR_FAISS_CONFIG); // reads VECTOR_FAISS_*
VectorFaiss.named('docs').configure({ folder: './data/faiss' }); // {} for memory only
```

| Key                             | Option           | Meaning                                                                       |
| ------------------------------- | ---------------- | ----------------------------------------------------------------------------- |
| `VECTOR_FAISS_FOLDER`           | `folder`         | the folder of the collections; in memory only when missing                    |
| `VECTOR_FAISS_TIMEOUT_MS`       | `timeoutMs`      | how long a call may take                                                      |
| `VECTOR_FAISS_EAGER`            | `eager`          | opens at bootstrap; on its first call when missing                            |
| `VECTOR_FAISS_SAVE_INTERVAL_MS` | `saveIntervalMs` | how long after a change the collections are written; 60000, `0` only at close |

The config is read only when a store uses it. A store named other than `main` reads
`VECTOR_FAISS_<NAME>_*` (`VECTOR_FAISS_DOCS_FOLDER`).

Every collection is an exact flat index, built again on the first query after a change. Faiss has
no filters, so queries take none. With a folder, the collections are read at connect, the changed
ones written `saveIntervalMs` after a change (a minute by default, so a crash or a kill loses at
most the writes of that time; `0` writes only at close), and all of them written at close, each to
a temporary file renamed over the old one, so a crash never leaves half a file (vector-t114). The planned write
waits on `backgroundWork` of `@leyyo/core` (it never keeps the process alive) and runs as deferred
work, so the stop of the application waits for a write still going (vector-t233,
vector-t248). A write that fails
is logged as an error, never stops the other files, and is tried again after the next interval (vector-t113). A
file that cannot be read at connect is logged as an error and its collection left out; the store
opens with the others.

A store opens on its first call (an upsert, a query, a ping), and the driver loads its library
then; `eager` (`VECTOR_FAISS_EAGER`, or `VECTOR_EAGER` for every store, which wins) opens it at
bootstrap. Its config is read and checked at bootstrap either way, and `.native` exists once it
is open (after its first call or `await store.connect()`).

The main entry exports no library: a project that has `import { faiss } from '@leyyo/vector-faiss'`
changes it to `import { faiss } from '@leyyo/vector-faiss/sdk'`.

<!-- lists:start -->

## Environment variables

| Key                             | Type                 | Default    | Secret | Aliases |
| ------------------------------- | -------------------- | ---------- | ------ | ------- |
| `VECTOR_FAISS_FOLDER`           | text \| undefined    | (optional) |        |         |
| `VECTOR_FAISS_TIMEOUT_MS`       | integer \| undefined | (optional) |        |         |
| `VECTOR_FAISS_EAGER`            | boolean \| undefined | (optional) |        |         |
| `VECTOR_FAISS_SAVE_INTERVAL_MS` | integer \| undefined | (optional) |        |         |

Read only when an instance is configured with the config of the driver (on demand); an instance named other than `main` reads the same keys with its name after the prefix.

## Errors

The package defines no error classes.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                            | Message                                        |
| ------------------------------- | ---------------------------------------------- |
| `leyyo.vector.faiss.not-loaded` | The Faiss library is loaded when a store opens |

## Literals

The package defines no literals.

<!-- lists:end -->
