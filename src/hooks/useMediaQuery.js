import { useCallback, useSyncExternalStore } from 'react';

/** Whether a CSS media query holds now. False where the browser can't say. */
export function useMediaQuery(query) {
    const watch = useCallback((changed) => {
        const list = window.matchMedia?.(query);
        list?.addEventListener?.('change', changed);
        return () => list?.removeEventListener?.('change', changed);
    }, [query]);
    return useSyncExternalStore(watch, () => Boolean(window.matchMedia?.(query)?.matches), () => false);
}
