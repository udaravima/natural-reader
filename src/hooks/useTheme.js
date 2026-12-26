import { useLayoutEffect, useMemo } from 'react';

/**
 * Keep the optional stylesheet out of Classic. The scene lives in its own
 * frame so leaving the welcome screen releases its WebGL context.
 */
export function useTheme(darkMode, look = 'classic', showForest = true) {
    const custom = look !== 'classic';
    useLayoutEffect(() => {
        if (!custom) return;
        const sheet = document.createElement('link');
        sheet.rel = 'stylesheet';
        sheet.href = '/appearance/looks.css';
        document.head.append(sheet);
        return () => sheet.remove();
    }, [custom]);
    useLayoutEffect(() => {
        if (!custom) return;
        const root = document.documentElement;
        root.dataset.look = look;
        root.dataset.theme = darkMode ? 'dark' : 'light';
        return () => {
            delete root.dataset.look;
            delete root.dataset.theme;
        };
    }, [custom, darkMode, look]);
    const palette = look === 'both' ? (darkMode ? 'blackforest' : 'polarbear') : look;
    return useMemo(() => custom ? {
        dark: darkMode,
        bg: 'bg-[var(--water)]',
        bgSecondary: 'bg-[var(--floe)]',
        bgTertiary: 'bg-[var(--melt)]',
        text: 'text-[color:var(--ink)]',
        textSecondary: 'text-[color:var(--lead)]',
        textMuted: 'text-[color:var(--lead)]',
        border: 'border-[color:var(--line)]',
        borderSecondary: 'border-[color:var(--line)]',
        hover: 'hover:bg-[var(--melt)]',
        selection: 'selection:bg-[var(--sun)] selection:text-[color:var(--on-sun)]',
        canvasBg: 'bg-[var(--floe)]',
        viewportBg: 'bg-[var(--water)]',
        scene: showForest ? `/appearance/scene.html?look=${palette}${darkMode ? '&dark' : ''}` : null,
    } : ({
        dark: darkMode,
        bg: darkMode ? 'bg-slate-900' : 'bg-slate-50',
        bgSecondary: darkMode ? 'bg-slate-800' : 'bg-white',
        bgTertiary: darkMode ? 'bg-slate-700' : 'bg-slate-100',
        text: darkMode ? 'text-slate-100' : 'text-slate-900',
        textSecondary: darkMode ? 'text-slate-400' : 'text-slate-500',
        textMuted: darkMode ? 'text-slate-400' : 'text-slate-500',
        border: darkMode ? 'border-slate-700' : 'border-slate-200',
        borderSecondary: darkMode ? 'border-slate-600' : 'border-slate-100',
        hover: darkMode ? 'hover:bg-slate-700' : 'hover:bg-blue-50',
        selection: darkMode ? 'selection:bg-blue-900' : 'selection:bg-blue-200',
        canvasBg: darkMode ? 'bg-slate-800' : 'bg-white',
        viewportBg: darkMode ? 'bg-slate-950/50' : 'bg-slate-200/50',
    }), [custom, darkMode, palette, showForest]);
}
