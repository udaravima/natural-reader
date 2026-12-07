/**
 * Document identity = sha256 hex of file bytes.
 *
 * Hashed lazily on first use (e.g. when the user clicks "Ask about this page")
 * and cached in-memory per fileName so we don't re-hash on every interaction.
 * The cache is module-scoped, lives only for the page session, and is keyed by
 * fileName — different bytes under the same name get a fresh hash because we
 * re-derive when the cached entry doesn't match the size of the new buffer.
 */
const cache = new Map(); // fileName -> { size, hash }

// `crypto.subtle` exists only on HTTPS and localhost. On plain HTTP there is no hash: every function here then
// resolves null (the same answer as "no file"), and callers fall back to matching by name or say the bytes could
// not be read.
export function canHash() {
    return typeof globalThis.crypto?.subtle?.digest === 'function';
}

export async function sha256Hex(arrayBuffer) {
    if (!canHash()) return null;
    const digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
    return Array.from(new Uint8Array(digest))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
}

// Bumped per name by forgetDocHash, so a hash still being computed for the
// bytes that were replaced isn't cached afterwards (v2.2 Task C).
const generation = new Map(); // fileName -> number

export async function getOrComputeDocHash(fileName, arrayBuffer) {
    if (!fileName || !arrayBuffer) return null;
    const size = arrayBuffer.byteLength;
    const cached = cache.get(fileName);
    if (cached && cached.size === size) return cached.hash;
    const gen = generation.get(fileName) || 0;
    const hash = await sha256Hex(arrayBuffer);
    if (hash && (generation.get(fileName) || 0) === gen) cache.set(fileName, { size, hash });
    return hash;
}

// New bytes were just saved under this name (a file opened from disk or the
// server): the size check above can't tell two same-sized files apart, so
// the next lookup must hash afresh.
export function forgetDocHash(fileName) {
    cache.delete(fileName);
    generation.set(fileName, (generation.get(fileName) || 0) + 1);
}

export function clearDocHashCache() {
    for (const name of cache.keys()) generation.set(name, (generation.get(name) || 0) + 1);
    cache.clear();
}

// The open document's bytes: from the local library for a library document,
// else the bytes the reader kept when it opened it (a workspace file, which
// is never saved locally). Looking a workspace file up in the library by name
// would find a different book that happens to share it (v2.2 Task C).
export async function readOpenDocBytes({ fileName, inLibrary, bytes, getBook }) {
    if (!fileName) return null;
    if (inLibrary) return (await getBook(fileName))?.data || null;
    return bytes || null;
}

// The open document's id. Only a library document's hash is cached by name:
// the cache is keyed on the name, which a workspace file shares with others.
export async function openDocHash(source) {
    const data = await readOpenDocBytes(source);
    if (!data) return null;
    return source.inLibrary ? getOrComputeDocHash(source.fileName, data) : sha256Hex(data);
}

// The toast for a document whose id came back null. On plain HTTP that is because hashing isn't available, not
// because reading failed, and re-opening the file can't help.
export function noDocIdMessage() {
    return canHash()
        ? 'Could not read document bytes — re-open the file and try again.'
        : "Indexing from the reader needs a secure (https) connection. On this connection, add files from a project's Documents tab (Upload files).";
}
