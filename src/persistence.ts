import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export function isPersistentNodeKey(value: string): boolean {
    return /^sha256:[a-f0-9]{64}$/.test(value);
}

/** Stable report-local formatting identity, not encryption or anonymisation. */
export function persistentNodeKey(runtimeId: string): string {
    return isPersistentNodeKey(runtimeId) ? runtimeId
        : `sha256:${bytesToHex(sha256(new TextEncoder().encode(runtimeId)))}`;
}
