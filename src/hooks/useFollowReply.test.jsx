import { useRef } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { useFollowReply } from './useFollowReply';
import { nowSaying } from '../lib/speech/nowSaying';

// A page of paragraphs, each 50 px high, in a list that shows 400 px. The comfortable part is 48 to 352.
const LINE = 50;
const HEIGHT = 400;
let clock = 0;
let speaker = null;
const list = () => screen.getByRole('region');
const rowOf = (el) => [...document.querySelectorAll('p')].indexOf(el.closest('p'));
const rect = (top, height) => ({ top, bottom: top + height, height });

function Chat({ chatId = 'c1', messages, voicedId = null }) {
  const listRef = useRef(null);
  const { away, voiced, onScroll, back } = useFollowReply({ listRef, chatId, messages, voicedId });
  return (
    <>
      <div role="region" ref={listRef} onScroll={onScroll}>
        <div>{messages.map((m) => (
          <div key={m.id} data-message-id={m.id}>
            {m.thinking?.map((text, i) => <p key={i}>{text}</p>)}
            {m.lines.length > 0 && <div data-reply-text>{m.lines.map((text, i) => <p key={i}>{text}</p>)}</div>}
          </div>
        ))}</div>
      </div>
      {away && <button onClick={back}>{voiced ? 'Back to the voice' : 'Latest message'}</button>}
    </>
  );
}

const lines = (n, word = 'reply') => Array.from({ length: n }, (_, i) => `This ${word} has a line called ${word}${i}.`);
const user = (id) => ({ id, role: 'user', lines: ['A question of mine.'] });
const reply = (id, n) => ({ id, role: 'assistant', lines: lines(n, id) });
const say = (id, i) => act(() => speaker.say(`This ${id} has a line called ${id}${i}.`));
/** The row of the page at the top of the list. */
const topRow = () => list().scrollTop / LINE;
const byHand = (top) => {
  fireEvent.wheel(list());
  list().scrollTop = top;
  fireEvent.scroll(list());
};
const button = () => screen.queryByRole('button')?.textContent ?? null;

beforeEach(() => {
  clock = 0;
  speaker = null;
  vi.spyOn(performance, 'now').mockImplementation(() => { clock += 2000; return clock; });
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => document.querySelectorAll('p').length * LINE);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT);
  Element.prototype.scrollTo = vi.fn(function scrollTo({ top }) { this.scrollTop = top; });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box() {
    if (this.getAttribute('role') === 'region') return rect(0, HEIGHT);
    const rows = this.querySelectorAll('p');
    return rect(rowOf(rows[0]) * LINE - list().scrollTop, rows.length * LINE);
  });
  Range.prototype.getBoundingClientRect = function box() {
    return rect(rowOf(this.startContainer.parentElement) * LINE - list().scrollTop, 20);
  };
});
afterEach(() => {
  act(() => speaker?.end());
  vi.restoreAllMocks();
  delete Range.prototype.getBoundingClientRect;
  delete Element.prototype.scrollTo;
});

describe('useFollowReply without a voice', () => {
  it('stays at the end while a reply is written, and leaves whoever scrolls up alone', () => {
    const { rerender } = render(<Chat messages={[user('u1'), reply('a1', 20)]} />);
    expect(list().scrollTop).toBe(21 * LINE - HEIGHT);
    rerender(<Chat messages={[user('u1'), reply('a1', 30)]} />);
    expect(list().scrollTop).toBe(31 * LINE - HEIGHT);
    byHand(100);
    rerender(<Chat messages={[user('u1'), reply('a1', 40)]} />);
    expect(list().scrollTop).toBe(100);
    expect(button()).toBe('Latest message');
    fireEvent.click(screen.getByRole('button'));
    expect(list().scrollTop).toBe(41 * LINE - HEIGHT);
    expect(button()).toBeNull();
  });
  it('comes along with a message of their own, but not when the server gives it its id', () => {
    const before = [user('u1'), reply('a1', 30)];
    const { rerender } = render(<Chat messages={before} />);
    byHand(100);
    rerender(<Chat messages={[...before, user('u-local'), reply('a-local', 1)]} />);
    expect(list().scrollTop).toBe(33 * LINE - HEIGHT);
    byHand(200);
    rerender(<Chat messages={[...before, user('u2'), reply('a2', 1)]} />);
    expect(list().scrollTop).toBe(200);
  });
  it('goes along when a drawing comes after the text, not when they open something themselves', () => {
    let grow;
    vi.stubGlobal('ResizeObserver', class { constructor(tell) { grow = tell; } observe() {} disconnect() {} });
    render(<Chat messages={[user('u1'), reply('a1', 20)]} />);
    const more = () => { list().querySelector('[data-reply-text]').append(document.createElement('p')); act(() => grow()); };
    more();
    expect(list().scrollTop).toBe(22 * LINE - HEIGHT);
    vi.mocked(performance.now).mockReturnValue(50_000);
    fireEvent.pointerDown(list());
    more();
    expect(list().scrollTop).toBe(22 * LINE - HEIGHT);
    vi.mocked(performance.now).mockReturnValue(60_000);
    byHand(0);
    vi.mocked(performance.now).mockReturnValue(70_000);
    more();
    expect(list().scrollTop).toBe(0);
    vi.unstubAllGlobals();
  });
  it('opens another chat at its end', () => {
    const { rerender } = render(<Chat messages={[user('u1'), reply('a1', 40)]} />);
    byHand(100);
    rerender(<Chat chatId="c2" messages={[user('u7'), reply('a7', 20)]} />);
    expect(list().scrollTop).toBe(21 * LINE - HEIGHT);
    expect(button()).toBeNull();
  });
});

describe('useFollowReply with a voice', () => {
  const started = (n = 40) => {
    const view = render(<Chat messages={[user('u1'), reply('a1', 1)]} />);
    act(() => { speaker = nowSaying.begin(); });
    view.rerender(<Chat messages={[user('u1'), reply('a1', n)]} />);
    return view;
  };

  it('a reply written far ahead of the voice stays at its start, then goes with the voice', () => {
    started();
    expect(topRow()).toBeLessThanOrEqual(1);
    say('a1', 0);
    expect(topRow()).toBeLessThanOrEqual(1);
    for (let i = 1; i < 40; i += 1) {
      say('a1', i);
      const top = (i + 1) * LINE - list().scrollTop;
      expect(top, `line ${i}`).toBeGreaterThanOrEqual(48);
      expect(top, `line ${i}`).toBeLessThanOrEqual(380);
    }
    expect(list().scrollTop).toBe(41 * LINE - HEIGHT);
  });
  it('goes along with its thinking, then stays where its text begins', () => {
    const thought = (n, text = []) => [user('u1'), { ...reply('a1', 0), thinking: lines(n, 'thought'), lines: text }];
    const view = render(<Chat messages={thought(1)} />);
    act(() => { speaker = nowSaying.begin(); });
    view.rerender(<Chat messages={thought(30)} />);
    expect(list().scrollTop).toBe(31 * LINE - HEIGHT);
    view.rerender(<Chat messages={thought(30, lines(20, 'a1'))} />);
    expect(31 * LINE - list().scrollTop).toBe(48);
  });
  it('moves only when the line has left the comfortable part', () => {
    started();
    say('a1', 0);
    const before = list().scrollTop;
    say('a1', 3);
    expect(list().scrollTop).toBe(before);
  });
  it('a short reply is simply shown whole', () => {
    started(5);
    say('a1', 0);
    expect(list().scrollTop).toBe(0);
  });
  it('leaves whoever scrolls away alone, and one press brings them back', () => {
    started();
    say('a1', 10);
    byHand(30 * LINE);
    expect(button()).toBe('Back to the voice');
    say('a1', 11);
    say('a1', 12);
    expect(topRow()).toBe(30);
    fireEvent.click(screen.getByRole('button'));
    expect(button()).toBeNull();
    expect(13 * LINE - list().scrollTop).toBe(HEIGHT * 0.3);
    say('a1', 25);
    expect(26 * LINE - list().scrollTop).toBe(HEIGHT * 0.3);
  });
  it('goes on by itself once they have scrolled back to the line', () => {
    started();
    say('a1', 10);
    byHand(30 * LINE);
    byHand(8 * LINE);
    expect(button()).toBeNull();
    say('a1', 20);
    expect(21 * LINE - list().scrollTop).toBe(HEIGHT * 0.3);
  });
  it('a smooth scroll of its own is not taken for theirs', () => {
    started();
    vi.mocked(performance.now).mockReturnValue(5);
    Element.prototype.scrollTo.mockImplementation(function halfway() { this.scrollTop = 40; });
    say('a1', 20);
    fireEvent.scroll(list());
    expect(button()).toBeNull();
    fireEvent.wheel(list());
    fireEvent.scroll(list());
    expect(button()).toBe('Back to the voice');
  });
  it('stays where it is for words it cannot find', () => {
    started();
    say('a1', 10);
    const before = list().scrollTop;
    act(() => speaker.say('Nothing on the page says this at all.'));
    expect(list().scrollTop).toBe(before);
  });
  it('finds the line when the chat is opened in the middle of a reply', () => {
    speaker = nowSaying.begin();
    speaker.say('This a1 has a line called a120.');
    render(<Chat messages={[user('u1'), reply('a1', 40)]} />);
    const top = 21 * LINE - list().scrollTop;
    expect(top).toBeGreaterThanOrEqual(48);
    expect(top).toBeLessThanOrEqual(352);
  });
  it('finds the line again after its text was replaced', () => {
    const { rerender } = started();
    say('a1', 10);
    const row = list().querySelectorAll('p')[11];
    row.replaceChildren(document.createTextNode(row.textContent));
    rerender(<Chat messages={[user('u1'), reply('a1', 41)]} />);
    byHand(30 * LINE);
    fireEvent.click(screen.getByRole('button'));
    expect(11 * LINE - list().scrollTop).toBe(HEIGHT * 0.3);
  });
  it('a message sent while an older reply is read aloud is shown, with the way back to the voice', () => {
    const messages = [user('u1'), reply('a1', 40)];
    const { rerender } = render(<Chat messages={messages} />);
    act(() => { speaker = nowSaying.begin(); });
    rerender(<Chat messages={messages} voicedId="a1" />);
    say('a1', 3);
    rerender(<Chat messages={[...messages, user('u2'), reply('a2', 1)]} voicedId="a1" />);
    expect(list().scrollTop).toBe(43 * LINE - HEIGHT);
    fireEvent.scroll(list());
    say('a1', 4);
    rerender(<Chat messages={[...messages, user('u2'), reply('a2', 20)]} voicedId="a1" />);
    expect(list().scrollTop).toBe(62 * LINE - HEIGHT);   // and the new reply is followed as it is written
    fireEvent.click(screen.getByRole('button', { name: 'Back to the voice' }));
    expect(5 * LINE - list().scrollTop).toBe(HEIGHT * 0.3);
  });
  it('a new Talk reply never takes the page back to the one before', () => {
    const messages = [user('u1'), reply('a1', 40)];
    const { rerender } = render(<Chat messages={messages} />);
    act(() => { speaker = nowSaying.begin(); });          // Talk begins before its message is in the chat
    expect(list().scrollTop).toBe(41 * LINE - HEIGHT);
    rerender(<Chat messages={[...messages, user('u2'), reply('a2', 30)]} />);
    say('a2', 0);
    expect(42 * LINE - list().scrollTop).toBe(48);
  });
  it('finds short lines too when the chat is opened far into a reply', () => {
    const items = Array.from({ length: 60 }, (_, i) => `Item ${i}, two of them`);
    speaker = nowSaying.begin();
    items.slice(0, 50).forEach((text) => speaker.say(text));
    render(<Chat messages={[user('u1'), { ...reply('a1', 0), lines: items }]} />);
    expect(50 * LINE - list().scrollTop).toBe(48);
  });
  it('reading an older reply aloud goes to that one', () => {
    const messages = [user('u1'), reply('a1', 30), user('u2'), reply('a2', 30)];
    const { rerender } = render(<Chat messages={messages} />);
    act(() => { speaker = nowSaying.begin(); });
    rerender(<Chat messages={messages} voicedId="a1" />);
    expect(topRow()).toBeLessThanOrEqual(1);
    say('a1', 0);
    expect(topRow()).toBeLessThanOrEqual(1);
  });
  it('read to its end, the end comes into view; stopped halfway, the page stays and offers the way there', () => {
    started();
    say('a1', 10);
    const before = list().scrollTop;
    act(() => speaker.end());
    expect(list().scrollTop).toBe(before);
    expect(button()).toBe('Latest message');
    act(() => { speaker = nowSaying.begin(); });
    say('a1', 38);
    act(() => speaker.end());
    expect(list().scrollTop).toBe(41 * LINE - HEIGHT);
    expect(button()).toBeNull();
  });
});
