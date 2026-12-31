import { describe, expect, it } from 'vitest';
import { aboutInShort, profileInUse, projectGone } from './goesWith';

const A = { id: 'a', name: 'Tutor' }, B = { id: 'b', name: 'Librarian', isDefault: true };

describe('what the next message goes out with', () => {
    it('names the pick, else the chat’s own profile even when it is off now, else the default', () => {
        expect(profileInUse([A, B], 'a')).toBe(A);
        expect(profileInUse([A, B], 'gone', { id: 'c', name: 'Old' }).name).toBe('Old');
        expect(profileInUse([A, B])).toBe(B);
        expect(profileInUse([A])).toBe(A);
        expect(profileInUse([])).toBeNull();
    });

    it('says what the chat is about', () => {
        expect(aboutInShort(null)).toBeNull();
        expect(aboutInShort({ kind: 'none' })).toBeNull();
        expect(aboutInShort({ kind: 'library' })).toBe('your library');
        expect(aboutInShort({ kind: 'document' }, 'Harbor.pdf')).toBe('Harbor.pdf');
        expect(aboutInShort({ kind: 'document' })).toBe('this document');
        expect(aboutInShort({ kind: 'project', project: { id: 'h', name: 'Harbor' } })).toBe('Harbor');
        expect(aboutInShort({ kind: 'projects', projectIds: ['h'], projectNames: ['Harbor'] })).toBe('Harbor');
        expect(aboutInShort({ kind: 'projects', projectIds: ['h', 'i', 'j'], projectNames: ['Harbor', 'Hill', 'Lab'] })).toBe('Harbor +2');
        expect(aboutInShort({ kind: 'projects', projectIds: ['h', 'i'] })).toBe('2 projects');
    });

    it('notices a project that is no longer there', () => {
        const gone = { kind: 'project', project: { id: 'h', name: null } };
        expect(aboutInShort(gone)).toBe('Project unavailable');
        expect(projectGone(gone)).toBe(true);
        expect(projectGone({ kind: 'project', project: { id: 'h', name: 'Harbor' } })).toBe(false);
        expect(projectGone(null)).toBe(false);
    });
});
