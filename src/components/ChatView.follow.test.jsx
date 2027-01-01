import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { AssistantMarkdown } from './ChatView';
import { replyTexts } from '../lib/speech/pieces';
import { findSaid, wordsOf } from '../lib/speech/saidPlace';

const DOC = { docId: 'a'.repeat(64), docName: 'Harbour guide.pdf' };
// Everything that is written one way and said another, and words that come back.
const REPLY = `## The harbour in winter

In short: the harbour stays open (page 3). About 50% of the boats leave, and ~12 stay at pier_2 all winter.

For example, the keeper checks the ropes every day (page 4, "ropes are checked daily"). For example, a frozen rope breaks.

| Month | Boats | Notes |
| --- | --- | --- |
| December | 24 | The ice comes late |
| January | 12 | The ice stays for weeks |

1. **Check the ropes**, see the [rope guide](https://example.com/ropes) first.
2. Run \`harbour --status\` and read \`notes_v2.txt\`.
3. Check the ropes again.

\`\`\`bash
# the keeper checks the ropes every day
harbour --status

echo "Check the ropes again."
\`\`\`

> The ice comes late, but it comes.

No. The harbour never closes for long: it costs €1,200 a day & nobody wants that. In short: the harbour stays open.

- Tea → for the crew
- Soup

The keeper checks the ropes every day, also on Sunday.`;

describe('the voice and the page', () => {
  it('every part said is found in its own place, in order', () => {
    const { container } = render(<AssistantMarkdown content={REPLY} darkMode={false} citeDoc={DOC} onOpenCitation={() => {}} />);
    const words = wordsOf(container.querySelectorAll('[data-reply-text]'));
    let next = 0;
    const seen = replyTexts(REPLY).map((text) => {
      const place = findSaid(words, text, next);
      ({ next } = place);
      const { tagName, textContent } = place.start.node.parentElement.closest('p,li,td,th,h2');
      return `${tagName} ${textContent.slice(0, 16)} | ${words.slice(place.index, place.index + 4).map((w) => w.word).join(' ')}`;
    });
    expect(seen).toEqual([
      'H2 The harbour in w | the harbour in winter',
      'P In short: the ha | about 50 of the',
      'P For example, the | for example the keeper',
      'P For example, the | for example a frozen',
      'TH Month | month boats notes december',
      'TD December | december 24 the ice',
      'TD January | january 12 the ice',
      'LI Check the ropes, | check the ropes see',
      'LI Run harbour --st | run harbour status and',
      'LI Check the ropes  | check the ropes again',
      'P The ice comes la | the ice comes late',
      'P No. The harbour  | no the harbour never',
      'P No. The harbour  | the harbour never closes',
      'P No. The harbour  | in short the harbour',
      'LI Tea → for the cr | tea for the crew',
      'LI Soup | soup the keeper checks',
      'P The keeper check | the keeper checks the',
    ]);
  });
});
