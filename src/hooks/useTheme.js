import { useLayoutEffect, useMemo } from 'react';

/**
 * The floating read-aloud button's colours (lib/voiceButtons.js): its disc, the dots and the sign on the disc, the
 * dots beyond it, a sign with no disc behind it, and that sign's outline.
 */
const VOICE = {
    classic: [
        { disc: '#005d55', dot: '#abe8da', icon: '#ffffff', out: '#087f73', ink: '#13232e', page: '#f4f8f8' },
        { disc: '#114f48', dot: '#abe8da', icon: '#ffffff', out: '#47c6b4', ink: '#eaf0f2', page: '#13232e' },
    ],
    polarbear: [
        { disc: '#0e2a35', dot: '#f3b566', icon: '#fafbf8', out: '#b9650f', ink: '#0e2a35', page: '#cbdade' },
        { disc: '#1a3741', dot: '#f0a850', icon: '#fafbf8', out: '#f0a850', ink: '#e4edec', page: '#06151b' },
    ],
    blackforest: [
        { disc: '#13282a', dot: '#ffc37a', icon: '#fff0d9', out: '#a84f0c', ink: '#13282a', page: '#d5e0dd' },
        { disc: '#14302b', dot: '#ffc37a', icon: '#fff0d9', out: '#ffc37a', ink: '#fff0d9', page: '#050c0c' },
    ],
};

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
    const palette = look === 'both' ? (darkMode ? 'blackforest' : 'polarbear') : look;
    // data-palette is the look on screen now: index.css hangs the action colours of both looks on it.
    useLayoutEffect(() => {
        if (!custom) return;
        const { dataset } = document.documentElement;
        Object.assign(dataset, { look, palette, theme: darkMode ? 'dark' : 'light' });
        return () => { for (const key of ['look', 'palette', 'theme']) delete dataset[key]; };
    }, [custom, darkMode, look, palette]);
    return useMemo(() => custom ? {
        dark: darkMode,
        voice: VOICE[palette][Number(darkMode)],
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
        voice: VOICE[palette][Number(darkMode)],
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
