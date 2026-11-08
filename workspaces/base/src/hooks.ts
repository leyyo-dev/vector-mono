import { HookSet, type SourceHook } from '@leyyo/core';

/**
 * The hook of the vector connections (`docs/hooks.md` of leyyo/common-mono): `opened` when a
 * connection opened, `closed` when it closed. Attached with the pool's `hook(...)`.
 */
export type VectorHook = SourceHook;

/** The hooks attached to the pool; the base calls them, the pool attaches them. */
export const vectorHooks: HookSet<VectorHook> = new HookSet<VectorHook>('vector', '@leyyo/vector');
