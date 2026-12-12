import { useState } from 'react';
import { BookOpen, Sparkles } from 'lucide-react';

const passage = 'The lighthouse had been dark for years. Tonight it blinked twice, the signal her father used to give when he came home.';
const story = `The Last Crossing.

${passage}

Mira set her cup on the sill. From the kitchen window she could just make out a white line in the black water. A boat was heading out to the island.

She took the path down to the dock. A lantern hung from the last post, and beneath it lay a coil of new rope. Someone had painted the old ferry blue.

On the bench there was a ticket with her name on it. On the back, in her father's careful hand, were three words.

Your turn now.`;

export default function ReadingSample({ canChat, onOpenSample, theme }) {
    const [summary, setSummary] = useState(false);
    return (
        <section className={`sample ${theme.bgSecondary} ${theme.border}`} aria-label="Sample story">
            <div key={String(summary)} className="sample-sky" aria-hidden="true" />
            <div className="sample-copy">
                <h3>The Last Crossing</h3>
                <p className="sample-passage">{passage}</p>
                {canChat && <>
                    <div className="flex items-center flex-wrap gap-x-2 mt-4">
                        <span className="flex items-center gap-1 font-semibold text-sm text-blue-600 mr-auto">
                            <Sparkles size={16} aria-hidden="true" /> AI example
                        </span>
                        <div className="sample-options" role="group" aria-label="Example response">
                            <button aria-pressed={!summary} onClick={() => setSummary(false)}>Explain</button>
                            <button aria-pressed={summary} onClick={() => setSummary(true)}>Summarize</button>
                        </div>
                    </div>
                    <div aria-live="polite" aria-atomic="true"><p key={String(summary)} className={`sample-answer ${theme.textSecondary}`}>
                        {summary ? 'A long-dark lighthouse flashes a familiar signal from her father.'
                            : 'Two flashes turn a distant light into a personal message. Could her father be coming home?'}
                    </p></div>
                </>}
                <button className="sample-open text-blue-600" onClick={() => onOpenSample(story, 'The Last Crossing.txt')}>
                    <BookOpen size={18} aria-hidden="true" /> Open sample story
                </button>
            </div>
        </section>
    );
}
