import { createHash } from 'node:crypto';

/**
 * Name-based UUIDs of version 5 (SHA-1), as RFC 9562 (formerly RFC 4122) defines them.
 * @see RFC 9562
 */
export interface UuidV5 {
  /**
   * The UUID v5 of a name in a namespace: the SHA-1 of the namespace's 16 bytes and the name's
   * UTF-8 bytes, cut to 16 bytes, with the version (5) and the variant (RFC) set; lowercase.
   */
  of(namespace: string, name: string): string;
}

class UuidV5Impl implements UuidV5 {
  of(namespace: string, name: string): string {
    const hash = createHash('sha1')
      .update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
      .update(name, 'utf8')
      .digest();
    hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
    hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
    const hex = hash.subarray(0, 16).toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}

/** Makes UUID v5s; the Qdrant driver's point ids of record ids that are not UUIDs. */
export const uuidV5: UuidV5 = new UuidV5Impl();
