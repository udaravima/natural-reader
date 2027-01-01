/**
 * Finds the code in a reply that may still be arriving, so that no voice reads it: a fenced block, and an SVG written
 * without a fence. `feed` gives back what is certain so far, with each block replaced by an empty line and spaces of
 * the same length: a sentence ends before it, and every position in the reply stays true. `flush` gives the rest. A
 * block the reply never closed is code to its end, as it is on the screen.
 *
 * Only the start of a line opens a block, so "the ``` marks" or "an <svg> tag" in a sentence never silences what
 * follows. Python twin for phone calls: CodeHider in server/phone/sentences.py. Both keep their place instead of
 * looking at the whole reply again for each piece that arrives.
 *
 * `onBlock({ start, end, svg, indent })` is told each block: `svg` for one without a fence, `indent` what is before it
 * on its line.
 */
const LEAD = '(?:[ \\t>]|(?:[-*+•]|\\d{1,9}[.)])[ \\t])*';   // quotes and list marks before it
const OPENS = new RegExp(`(${LEAD})(?:(\`{3,})[^\`\\n]*\\n|<svg\\s[^<>=]*=)`, 'iy');
const MAY_OPEN = new RegExp(`${LEAD}(?:[-*+•]|\\d{1,9}[.)]?|\`{1,2}|\`{3,}[^\`\\n]*|<(?:s(?:v(?:g(?:\\s[^<>=]*)?)?)?)?)?$`, 'iy');
const FENCE_END = /[ \t>]*(`{3,})[ \t\r]*(?=\n|$)/y;
const MAY_END = /[ \t>]*`*[ \t\r]*$/y;
const SVG_END = /<\/svg>/gi;
const SVG_END_LENGTH = 6;

const at = (rule, text, pos) => { rule.lastIndex = pos; return rule.exec(text); };

export function createCodeHider(onBlock) {
  let held = '';
  let offset = 0;       // where `held` starts in the reply
  let fresh = true;     // `held` starts a line
  let code = null;      // the block it is in: { start, marks (0: an SVG), indent, shown }

  const blank = (length) => {
    const lead = '\n\n'.slice(Math.min(2, code.shown), Math.min(2, code.shown + length));
    code.shown += length;
    return lead + ' '.repeat(length - lead.length);
  };

  const run = (last) => {
    let out = '';
    let pos = 0;
    const nextLine = () => { const end = held.indexOf('\n', pos); return end < 0 ? held.length : end + 1; };
    const close = (end) => {
      out += blank(end - pos);
      onBlock?.({ start: code.start, end: offset + end, svg: !code.marks, indent: code.indent });
      code = null;
      pos = end;
      fresh = false;
    };
    while (pos < held.length) {
      if (code && !code.marks) {
        const end = at(SVG_END, held, pos);
        if (end) { close(end.index + SVG_END_LENGTH); continue; }
        const sure = last ? held.length : Math.max(pos, held.length - SVG_END_LENGTH + 1);
        out += blank(sure - pos);
        pos = sure;
        break;
      }
      if (code) {
        const end = fresh && at(FENCE_END, held, pos);
        const whole = end && (last || end[0].length + pos < held.length);
        if (whole && end[1].length >= code.marks) { close(pos + end[0].length); continue; }
        if (fresh && !last && at(MAY_END, held, pos)) break;
        const next = nextLine();
        out += blank(next - pos);
        fresh = held[next - 1] === '\n';
        pos = next;
        continue;
      }
      const opens = fresh && at(OPENS, held, pos);
      if (opens) {
        const [all, indent, marks = ''] = opens;
        out += indent;
        code = { start: offset + pos + indent.length, marks: marks.length, indent, shown: 0 };
        out += blank(all.length - indent.length);
        pos += all.length;
        fresh = true;
        continue;
      }
      if (fresh && !last && at(MAY_OPEN, held, pos)) break;
      const next = nextLine();
      out += held.slice(pos, next);
      fresh = held[next - 1] === '\n';
      pos = next;
    }
    held = held.slice(pos);
    offset += pos;
    return out;
  };

  return {
    feed(delta) {
      held += delta;
      return run(false);
    },
    flush() {
      const out = run(true);
      if (code) onBlock?.({ start: code.start, end: offset, svg: !code.marks, indent: code.indent });
      code = null;
      fresh = true;
      return out;
    },
  };
}

/** The same for a text that is all there. */
export function hideCode(text) {
  const hider = createCodeHider();
  return hider.feed(text) + hider.flush();
}
