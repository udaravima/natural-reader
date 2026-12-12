/** The context size the server will load a model with, from its entry in the
 * models list. The server says it as `context_size: { fixed, auto }` (snake_case,
 * and only for a model it sizes: a self-hosted Ollama one); null for any other.
 * `fixedNumCtx` is the size the admin or the environment decided (null = nobody
 * did); `autoNumCtx` is what "Auto" resolves to. Tokens. */
export function serverContextSize(entry) {
    const cs = entry?.context_size;
    if (!cs || typeof cs !== 'object' || !Number.isFinite(cs.auto)) return null;
    return { fixedNumCtx: Number.isFinite(cs.fixed) ? cs.fixed : null, autoNumCtx: cs.auto };
}
