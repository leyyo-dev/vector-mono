/** A metadata field name every store takes: a letter, then letters, digits or `_`, 64 at most. */
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** What the drivers and layers of the package share. */
class VectorDriverTool {
  /** Whether a metadata field name is one every store takes (`[A-Za-z][A-Za-z0-9_]{0,63}`). */
  isFieldName(name: string): boolean {
    return FIELD.test(name);
  }

  /** A name as a double-quoted SQL identifier, its quotes doubled. */
  quote(name: string): string {
    return `"${name.replaceAll('"', '""')}"`;
  }
}

/** What the drivers share: `vectorDriverTool.isFieldName(key)`, `vectorDriverTool.quote(table)`. */
export const vectorDriverTool = new VectorDriverTool();
