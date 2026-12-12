// Rough token estimate for the context meter. chars/4 is deliberate — a real
// tokenizer would mean shipping per-model vocabularies to the browser for a
// readout whose only job is to say "you are getting close".
export const estimateTokens = (texts = []) =>
    Math.ceil(texts.reduce((n, t) => n + (typeof t === 'string' ? t.length : 0), 0) / 4);

// A length stop can mean either a full context or a reply limit. The
// browser does not know which limit the server applied.
export const truncationMessage = (stats) => {
    if (stats?.doneReason !== 'length') return null;
    const prompt = stats.promptEvalCount || 0;
    const reply = stats.evalCount || 0;
    return `Reply cut short at the model’s limit (${prompt} prompt + ${reply} reply = ${prompt + reply}). `
        + 'Ask to continue or try a shorter prompt.';
};
