import { useEffect, useRef } from 'react';
import { followNarration } from './followNarration';

/**
 * Renders a pseudo-page of plain text as scrollable sentence spans.
 * Used in place of the PDF canvas when the active document is a .txt file.
 * - Highlights the active sentence (driven by currentSentenceIndex).
 * - Supports native text selection so the existing "Read selection" flow works.
 * - `scale` is reused as a font-size multiplier (PDF zoom controls map to text size).
 */
export default function TextPageRenderer({
    theme,
    darkMode,
    sentences,
    currentSentenceIndex,
    scale,
    follow = true,
}) {
    const active = useRef(null);
    useEffect(() => {
        if (follow) followNarration(active.current);
    }, [follow, currentSentenceIndex, sentences]);
    const fontSize = Math.round(16 * scale);

    return (
        <div
            className={`${darkMode ? 'bg-slate-900' : 'bg-white'} ${theme.text} reading-page`}
            style={{
                fontSize: `${fontSize}px`,
                width: '100%',
                minHeight: '60vh',
            }}
        >
            {sentences.length === 0 ? (
                <p className={`${theme.textMuted} italic text-center mt-8`}>
                    (Empty page)
                </p>
            ) : (
                <div className="reading-column">
                    {sentences.map((text, i) => (
                        <span
                            key={i}
                            ref={currentSentenceIndex === i ? active : null}
                            aria-current={currentSentenceIndex === i ? 'true' : undefined}
                            className={`inline transition-colors duration-150 rounded-sm ${
                                currentSentenceIndex === i
                                    ? darkMode
                                        ? 'bg-blue-500/30 text-white'
                                        : 'bg-blue-200/80 text-slate-900'
                                    : ''
                            }`}
                        >
                            {text}{' '}
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
}
