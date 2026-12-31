import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import TalkPhone from './TalkPhone';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', hover: '' };
const CLIP = { id: 1, speechMs: 1500, endedAt: 1000, verdict: 'speech', text: 'Hello there', scores: {} };
const speech = (over = {}) => ({
  phase: 'listening', clips: [CLIP], muted: false, end: vi.fn(), toggleMute: vi.fn(), cutIn: vi.fn(), send: vi.fn(), ...over,
});
const view = (over = {}) => (
  <div>
    <p>The conversation</p>
    <TalkPhone theme={theme} speech={speech()} silenceMs={700} onSettings={vi.fn()} onPlace={vi.fn()} {...over} />
  </div>
);
const button = (name) => screen.queryByRole('button', { name });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const tray = () => screen.queryByRole('radiogroup', { name: 'Where the voices show' });
const elsewhere = () => fireEvent.pointerDown(screen.getByText('The conversation'));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('TalkPhone', () => {
  it('stands open until the first words, however long that takes, then folds', () => {
    const { rerender } = render(view({ speech: speech({ clips: [] }) }));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(button('Talk settings')).toBeInTheDocument();
    rerender(view({ speech: speech({ clips: [], phase: 'hearing' }) }));
    expect(tray()).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Hearing you');
  });

  it('coming back to a conversation that goes on, it is folded', () => {
    render(view());
    expect(tray()).toBeNull();
  });

  it.each([['behind'], ['row']])('%s: mutes in one tap, and the rest is one tap away', (place) => {
    const talk = speech();
    render(view({ place, speech: talk, children: <button type="button">Harbour guide</button> }));
    press('Mute');
    expect(talk.toggleMute).toHaveBeenCalledTimes(1);
    expect(button('Harbour guide')).toBeNull();
    press(/Talk controls$/);
    for (const name of ['Harbour guide', 'Talk settings']) expect(button(name)).toBeInTheDocument();
    expect(screen.getByText('What it heard (1)', { exact: false })).toBeInTheDocument();
    const ends = screen.getAllByRole('button', { name: 'End' });
    fireEvent.click(ends.at(-1));
    expect(talk.end).toHaveBeenCalledTimes(1);
  });

  it('interrupts while it speaks and sends while it hears, each in one tap, and offers neither while it listens', () => {
    const talk = speech();
    const { rerender } = render(view({ speech: talk }));
    expect(button('Interrupt') ?? button('Send now')).toBeNull();
    rerender(view({ speech: { ...talk, phase: 'speaking', muted: true } }));
    press('Interrupt');
    expect(talk.cutIn).toHaveBeenCalledTimes(1);
    rerender(view({ speech: { ...talk, phase: 'hearing' } }));
    press('Send now');
    expect(talk.send).toHaveBeenCalledTimes(1);
  });

  it('says once, for a screen reader, what it is doing', () => {
    const { rerender } = render(view({ speech: speech({ phase: 'speaking', muted: true }) }));
    expect(screen.getByRole('status')).toHaveTextContent('Speaking · Muted');
    press(/Talk controls$/);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    rerender(view({ readingBack: true }));
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
  });

  it('while someone reads back, the word leaves the text and the buttons stay', () => {
    render(view({ readingBack: true }));
    expect(button('Talk controls')).toHaveTextContent('');
    expect(button('Mute')).toBeInTheDocument();
  });

  it('folds on a tap elsewhere, and by itself when nobody touches it', () => {
    render(view());
    press(/Talk controls$/);
    elsewhere();
    expect(tray()).toBeNull();
    press(/Talk controls$/);
    act(() => { vi.advanceTimersByTime(7000); });
    fireEvent.pointerDown(tray());
    act(() => { vi.advanceTimersByTime(7000); });
    expect(tray()).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1500); });
    expect(tray()).toBeNull();
  });

  it('stays while a menu or what it heard is open, also when words come in', () => {
    const speaking = { value: 'auto', options: [{ code: 'auto', label: 'Auto' }, { code: 'si', label: 'Sinhala' }], onChange: vi.fn() };
    const { rerender } = render(view({ speaking }));
    press(/Talk controls$/);
    press('Speaking: Auto');
    act(() => { vi.advanceTimersByTime(20_000); });
    rerender(view({ speaking, speech: speech({ phase: 'hearing' }) }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Sinhala' }));
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(tray()).toBeNull();
  });

  it('waits for someone going through it by keyboard, but talking folds it and the focus moves along', () => {
    const { rerender } = render(view());
    press(/Talk controls$/);
    const settings = button('Talk settings');
    settings.matches = (selector) => selector === ':focus-visible' || Element.prototype.matches.call(settings, selector);   // jsdom has no keyboard focus
    settings.focus();
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(tray()).toBeInTheDocument();
    rerender(view({ speech: speech({ phase: 'hearing' }) }));
    expect(tray()).toBeNull();
    expect(button(/Talk controls$/)).toHaveFocus();
  });

  // One Escape at a time: the menu, then the controls, then the conversation.
  it('Escape closes the innermost first, and gives the focus back', () => {
    const end = vi.fn();
    const speaking = { value: 'auto', options: [{ code: 'auto', label: 'Auto' }, { code: 'si', label: 'Sinhala' }], onChange: vi.fn() };
    render(view({ speaking, speech: speech({ end }) }));
    press(/Talk controls$/);
    press('Speaking: Auto');
    const escape = () => fireEvent.keyDown(document.activeElement === document.body ? tray() : document.activeElement, { key: 'Escape' });
    escape();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(tray()).toBeInTheDocument();
    escape();
    expect(tray()).toBeNull();
    expect(button(/Talk controls$/)).toHaveFocus();
    expect(end).not.toHaveBeenCalled();
    escape();
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('Escape at the start ends it, as in the panel', () => {
    const end = vi.fn();
    render(view({ speech: speech({ clips: [], end }) }));
    expect(screen.getByRole('group', { name: 'Talk' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('changes where the voices show', () => {
    const onPlace = vi.fn();
    render(view({ onPlace }));
    press(/Talk controls$/);
    expect(screen.getByRole('radio', { name: 'Behind the text' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'In a slim row' }));
    expect(onPlace).toHaveBeenCalledWith('row');
  });

  it('says who hears the person and that it ignores quieter voices', () => {
    render(view({ heardBy: 'Google', settings: { gate: true, gate_db: 9 } }));
    press(/Talk controls$/);
    expect(screen.getByText('Heard by Google · Ignoring voices 9 dB quieter than yours')).toBeInTheDocument();
  });
});

// The same Escape rule in the panel: it used to end the conversation with a language menu open.
describe('Escape with a menu open', () => {
  it('is the menu\'s, also in the panel', async () => {
    const { default: TalkPanel } = await import('./TalkPanel');
    const talk = speech();
    const speaking = { value: 'auto', options: [{ code: 'auto', label: 'Auto' }, { code: 'si', label: 'Sinhala' }], onChange: vi.fn() };
    render(<TalkPanel theme={theme} speech={talk} silenceMs={700} speaking={speaking} />);
    press('Speaking: Auto');
    fireEvent.keyDown(button('Speaking: Auto'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(talk.end).not.toHaveBeenCalled();
  });
});
