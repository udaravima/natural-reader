import { hits } from '../lib/listSearch';
import { useState } from 'react';

export default function FilterList({ items, label, theme, textOf = item => item.title || 'Untitled', children }) {
    const [query, setQuery] = useState('');
    const term = query.trim().toLowerCase();
    const matches = term ? items.filter(item => hits(term, textOf(item))) : items;

    return (
        <>
            {(items.length > 8 || query) && (
                <div className={`sticky top-0 z-10 py-1 ${theme.bgSecondary}`} data-own-keys>
                    <input type="search" aria-label={label} placeholder={label} value={query}
                        onChange={event => setQuery(event.target.value)}
                        className={`w-full rounded-lg border px-3 py-2 text-base md:text-sm ${theme.border} ${theme.bgTertiary} ${theme.text}`} />
                    <div role="status" className={`text-xs ${theme.textMuted}`}>
                        {term && (matches.length ? `${matches.length} of ${items.length}` : 'No matches')}
                    </div>
                </div>
            )}
            {children(matches)}
        </>
    );
}
