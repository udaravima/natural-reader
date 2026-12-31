/** What the next message goes out with, in a few words, for the message box: who answers, and what about. */

/** The profile the next message uses, never none while there are any: the pick, else the chat's own, else the default. */
export function profileInUse(profiles = [], profileId = '', currentProfile = null) {
    return profiles.find((p) => p.id === profileId)
        ?? (currentProfile?.id ? currentProfile : null)
        ?? profiles.find((p) => p.isDefault)
        ?? profiles[0]
        ?? null;
}

/** `scope` (useChatScope) in short: a name, or null for no document. */
export function aboutInShort(scope, openDocName = null) {
    if (scope?.kind === 'projects') {
        const [first, ...rest] = scope.projectNames ?? [];
        const more = first ? rest.length : 0;
        return first ? `${first}${more ? ` +${more}` : ''}` : `${scope.projectIds.length} projects`;
    }
    if (scope?.kind === 'project') return scope.project?.name ?? 'Project unavailable';
    if (scope?.kind === 'library') return 'your library';
    if (scope?.kind === 'document') return openDocName ?? 'this document';
    return null;
}

/** A project this person can no longer see: the chat needs another choice. */
export const projectGone = (scope) => scope?.kind === 'project' && !scope.project?.name;
