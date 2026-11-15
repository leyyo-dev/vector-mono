/** A metadata field name every store takes: a letter, then letters, digits or `_`, 64 at most. */
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/**
 * Error codes of Node.js sockets and name lookups for a connection that broke or could not be
 * made. Any other code (`ERR_INVALID_ARG_TYPE`, `ENOENT`, ...) is no sign of the network.
 */
const NETWORK_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'EPIPE',
]);

/**
 * What the drivers and layers of the package share: `vectorDriverTool.isFieldName(key)`,
 * `vectorDriverTool.quote(table)`, `vectorDriverTool.isNetworkCode(e.code)`,
 * `vectorDriverTool.isFetchFailure(e)`.
 */
export interface VectorDriverTool {
  /** Whether a metadata field name is one every store takes (`[A-Za-z][A-Za-z0-9_]{0,63}`). */
  isFieldName(name: string): boolean;

  /** Whether a Node.js socket error code (`ECONNREFUSED`, `EAI_AGAIN`, ...) says the connection broke. */
  isNetworkCode(code: unknown): boolean;

  /**
   * Whether an error is the network failure of `fetch` (undici): a `TypeError` `fetch failed`, or
   * one whose cause has a network code. Any other `TypeError` is a mistake in the code.
   */
  isFetchFailure(e: unknown): boolean;

  /** A name as a double-quoted SQL identifier, its quotes doubled. */
  quote(name: string): string;
}

class VectorDriverToolImpl implements VectorDriverTool {
  isFieldName(name: string): boolean {
    return FIELD.test(name);
  }

  isNetworkCode(code: unknown): boolean {
    return typeof code === 'string' && NETWORK_CODES.has(code);
  }

  isFetchFailure(e: unknown): boolean {
    if (!(e instanceof TypeError)) {
      return false;
    }
    const cause: unknown = e.cause;
    const code =
      typeof cause === 'object' && cause !== null ? (cause as { code?: unknown }).code : undefined;
    return e.message === 'fetch failed' || this.isNetworkCode(code);
  }

  quote(name: string): string {
    return `"${name.replaceAll('"', '""')}"`;
  }
}

/** The one instance of `VectorDriverTool`. */
export const vectorDriverTool: VectorDriverTool = new VectorDriverToolImpl();
