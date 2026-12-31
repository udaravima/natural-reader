import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TalkPanel, { TalkButton } from './TalkPanel';
import { clipTimes, medianFirstSound } from '../../lib/speech/clipTimes';

const theme = { bg: '', bgTertiary: '', border: '', text: '', textSecondary: '' };
const speech = (over = {}) => ({
  phase: 'listening', clips: [], muted: false, end: vi.fn(), toggleMute: vi.fn(), cutIn: vi.fn(), ...over,
});
const draw = (over = {}) => render(<TalkPanel theme={theme} speech={speech()} silenceMs={700} {...over} />);
const CLIP = {
  id: 1, speechMs: 1500, endedAt: 1000, transcribedAt: 2000, firstTextAt: 2500, firstSentenceAt: 2800,
  firstAudioAt: 3200, verdict: 'speech', text: 'Hello there', scores: { noSpeech: 0.04, avgLogprob: -0.31 },
};

describe('TalkPanel', () => {
  it('names what it is doing, for a screen reader too', () => {
    draw({ speech: speech({ phase: 'hearing' }) });
    expect(screen.getByRole('status')).toHaveTextContent('Hearing you');
  });

  it('offers Mute and End', () => {
    const end = vi.fn();
    const toggleMute = vi.fn();
    draw({ speech: speech({ end, toggleMute }) });
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    fireEvent.click(screen.getByRole('button', { name: 'End' }));
    expect(toggleMute).toHaveBeenCalled();
    expect(end).toHaveBeenCalled();
  });

  it('says when muted, and that it can\'t hear', () => {
    draw({ speech: speech({ muted: true }) });
    expect(screen.getByRole('status')).toHaveTextContent('Muted');
    expect(screen.getByText(/can.t hear you/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeInTheDocument();
  });

  it('takes the focus when it opens, so Escape works at once', () => {
    draw();
    expect(screen.getByRole('group', { name: 'Talk' })).toHaveFocus();
  });

  it('leaves the focus with whoever has it, when the chat opens beside a page mid-conversation', () => {
    render(<button type="button">Reader</button>);
    screen.getByRole('button', { name: 'Reader' }).focus();
    draw();
    expect(screen.getByRole('button', { name: 'Reader' })).toHaveFocus();
  });

  it('Escape ends the conversation', () => {
    const end = vi.fn();
    draw({ speech: speech({ end }) });
    fireEvent.keyDown(screen.getByRole('group', { name: 'Talk' }), { key: 'Escape' });
    expect(end).toHaveBeenCalled();
  });

  it('while it speaks, a tap on the animation cuts in, and the words under it say so', () => {
    const cutIn = vi.fn();
    draw({ speech: speech({ phase: 'speaking', cutIn }) });
    expect(screen.getByText('Speak or tap to interrupt.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Interrupt' }));
    expect(cutIn).toHaveBeenCalled();
  });

  it('while it thinks, a tap stops that too', () => {
    draw({ speech: speech({ phase: 'thinking' }) });
    expect(screen.getByRole('button', { name: 'Interrupt' })).toBeInTheDocument();
  });

  it('keeps reply status and interruption available while the microphone is muted', () => {
    const cutIn = vi.fn();
    draw({ speech: speech({ phase: 'speaking', muted: true, cutIn }) });
    expect(screen.getByRole('status')).toHaveTextContent('Speaking · Muted');
    fireEvent.click(screen.getByRole('button', { name: 'Interrupt' }));
    expect(cutIn).toHaveBeenCalledOnce();
    expect(screen.queryByText(/speak or tap/i)).toBeNull();
    expect(screen.getByText(/^Tap to interrupt\. It can't hear you/)).toBeInTheDocument();
  });

  it('while it listens, there is nothing to cut', () => {
    draw();
    expect(screen.queryByRole('button', { name: 'Interrupt' })).not.toBeInTheDocument();
  });

  // The way out when a room's noise holds a turn open: the animation, so nothing moves under a thumb mid-sentence.
  it('while it hears you, a tap on the animation sends what you said', () => {
    const send = vi.fn();
    draw({ speech: speech({ phase: 'hearing', send }) });
    expect(screen.getByText('Pause, or tap to send now.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));
    expect(send).toHaveBeenCalled();
  });

  it('muted, it hears nothing, so there is nothing to send', () => {
    draw({ speech: speech({ phase: 'hearing', muted: true }) });
    expect(screen.queryByRole('button', { name: 'Send now' })).not.toBeInTheDocument();
  });

  it('while it listens, there is nothing to send yet', () => {
    draw();
    expect(screen.queryByRole('button', { name: 'Send now' })).not.toBeInTheDocument();
  });

  // A phone may keep its own gain whatever the app asks, and that weakens the voice gate: the numbers say so.
  it('says when the person turned automatic gain off and the browser kept it on, and copies both', () => {
    const writeText = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    draw({
      speech: speech({ clips: [CLIP], microphone: { autoGainControl: true } }),
      settings: { auto_gain: false, gate: true, gate_db: 9 },
    });
    expect(screen.getByText(/automatic gain is still on: this browser kept it/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy numbers' }));
    expect(JSON.parse(writeText.mock.calls[0][0])).toMatchObject({
      microphone: { autoGainControl: true }, settings: { auto_gain: false, gate: true, gate_db: 9 },
    });
  });

  it('says nothing about gain when the person left it on', () => {
    draw({ speech: speech({ clips: [CLIP], microphone: { autoGainControl: true } }), settings: { auto_gain: true } });
    expect(screen.queryByText(/automatic gain/i)).not.toBeInTheDocument();
  });

  // Whoever finds their turns cut short should see why at a glance.
  it('says when it is ignoring quieter voices, and not otherwise', () => {
    const { rerender } = draw({ settings: { gate: true, gate_db: 9 } });
    expect(screen.getByText('Ignoring voices 9 dB quieter than yours')).toBeInTheDocument();
    rerender(<TalkPanel theme={theme} speech={speech()} silenceMs={700} settings={{ gate: false, gate_db: 9 }} />);
    expect(screen.queryByText(/ignoring voices/i)).not.toBeInTheDocument();
  });

  it('opens the Talk settings', () => {
    const onSettings = vi.fn();
    draw({ onSettings });
    fireEvent.click(screen.getByRole('button', { name: 'Talk settings' }));
    expect(onSettings).toHaveBeenCalledTimes(1);
  });

  it('has no settings button when there is nowhere to open them', () => {
    draw();
    expect(screen.queryByRole('button', { name: 'Talk settings' })).not.toBeInTheDocument();
  });

  it('What it heard says the language and the model that heard each clip', () => {
    draw({ speech: speech({ clips: [{ ...CLIP, heardIn: 'si', heardBy: 'whisper-small-si' }] }) });
    expect(screen.getByTestId('clip-1')).toHaveTextContent('Heard in si by whisper-small-si');
  });

  // A long conversation's clips mustn't push the chat off the screen: the list scrolls inside a fixed height.
  it('what it heard scrolls inside itself, and keeps the newest clip in view', () => {
    const clips = [1, 2, 3].map((id) => ({ ...CLIP, id }));
    const { rerender } = draw({ speech: speech({ clips }) });
    const list = screen.getByTestId('clip-1').parentElement;
    expect(list.className).toMatch(/max-h-/);
    expect(list.className).toMatch(/overflow-y-auto/);
    Object.defineProperty(list, 'scrollHeight', { value: 900, configurable: true });
    rerender(<TalkPanel theme={theme} speech={speech({ clips: [...clips, { ...CLIP, id: 4 }] })} silenceMs={700} />);
    expect(list.scrollTop).toBe(900);
  });

  it('says nothing about gain when the browser turned it off as asked', () => {
    draw({ speech: speech({ clips: [CLIP], microphone: { autoGainControl: false } }), settings: { auto_gain: false } });
    expect(screen.queryByText(/automatic gain/i)).not.toBeInTheDocument();
  });

  it('asks for the microphone while it starts', () => {
    draw({ speech: speech({ phase: 'starting' }) });
    expect(screen.getByRole('status')).toHaveTextContent('Starting');
    expect(screen.getByText(/allow the microphone/i)).toBeInTheDocument();
  });

  it('says who hears the person when it isn\'t this server', () => {
    draw({ heardBy: 'Google Cloud' });
    expect(screen.getByText('Heard by Google Cloud')).toBeInTheDocument();
  });

  it('says nothing of the kind when this server hears them', () => {
    draw({ heardBy: 'this server' });
    expect(screen.queryByText(/heard by/i)).not.toBeInTheDocument();
  });

  // A drawing that starts again at every turn would jump instead of flowing from one voice to the other.
  it('keeps one drawing through every turn, with the button over it coming and going', () => {
    const { container, rerender } = draw();
    const canvas = container.querySelector('canvas');
    for (const phase of ['hearing', 'checking', 'thinking', 'speaking', 'listening']) {
      rerender(<TalkPanel theme={theme} speech={speech({ phase })} silenceMs={700} />);
      expect(container.querySelector('canvas')).toBe(canvas);
    }
  });

  it('turns grey once muted, but not while a reply is still speaking', () => {
    const { container, rerender } = draw({ speech: speech({ muted: true }) });
    expect(container.querySelector('.talk-stage')).toHaveClass('grayscale');
    rerender(<TalkPanel theme={theme} speech={speech({ phase: 'speaking', muted: true })} silenceMs={700} />);
    expect(container.querySelector('.talk-stage')).not.toHaveClass('grayscale');
  });

  it('puts every button in one row under the animation', () => {
    draw({ onSettings: vi.fn() });
    const row = screen.getByRole('button', { name: 'End' }).parentElement;
    for (const name of ['Talk settings', 'Mute']) expect(screen.getByRole('button', { name }).parentElement).toBe(row);
    expect(screen.getByRole('status').compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows each clip with what was decided and how long each step took', () => {
    draw({ speech: speech({ clips: [CLIP] }) });
    fireEvent.click(screen.getByText(/what it heard/i));
    const row = screen.getByTestId('clip-1');
    expect(row).toHaveTextContent('Hello there');
    expect(row).toHaveTextContent('Speech');
    expect(row).toHaveTextContent('0.04');
    expect(row).toHaveTextContent('Heard 1.00 s');
    expect(row).toHaveTextContent('First sound 2.90 s');
  });

  it('shows each stage on its own line with where it ran, and marks the slowest', () => {
    const clip = {
      ...CLIP, heardStartedAt: 1100, heardEngineSeconds: 0.7, heardWhere: 'Google Cloud', heardBy: 'chirp_2',
      replyDoneAt: 6000, replyWords: 35,
      sentences: [{ startedAt: 2800, doneAt: 3200, engine: 'kokoro', where: 'this server', engineSeconds: 0.3 }],
    };
    draw({ speech: speech({ clips: [clip] }) });
    fireEvent.click(screen.getByText(/what it heard/i));
    const row = screen.getByTestId('clip-1');
    expect(row).toHaveTextContent('Heard 1.00 s · chirp_2 (Google Cloud) 0.70 s · upload and wait 0.30 s');
    expect(row).toHaveTextContent('Model 0.80 s · first word 0.50 s · whole reply 4.00 s · 10 words/s');
    expect(row).toHaveTextContent('Voice 0.40 s · kokoro (this server) 0.30 s · network 0.10 s · 1 sentence');
    expect(screen.getByTestId('clip-1-slowest')).toHaveTextContent('Heard');
  });
});

describe('TalkButton', () => {
  const button = (over = {}) => render(
    <TalkButton theme={theme} status={{ enabled: true, ready: true }} selectedModel="ollama:m" busy={false}
      onStart={vi.fn()} {...over} />,
  );

  it('starts talking at a press', () => {
    const onStart = vi.fn();
    button({ onStart });
    fireEvent.click(screen.getByRole('button', { name: 'Talk' }));
    expect(onStart).toHaveBeenCalled();
  });

  it.each([
    ['the speech model is loading', { status: { enabled: true, ready: false, state: 'loading' } }, /getting ready/i],
    ['the speech engine is broken', { status: { enabled: true, ready: false, state: 'error' } }, /ask your admin/i],
    ['no model is chosen', { selectedModel: '' }, /pick a model/i],
    ['a reply is still being written', { busy: true }, /reply to finish/i],
  ])('waits while %s, and says why', (_, over, why) => {
    button(over);
    const talk = screen.getByRole('button', { name: 'Talk' });
    expect(talk).toBeDisabled();
    expect(talk.title).toMatch(why);
  });
});

describe('clipTimes', () => {
  it('counts from when the person stopped talking, silence included, in seconds', () => {
    expect(clipTimes(CLIP, 700)).toMatchObject({
      whisper: 1, model: 0.8, voice: 0.4, firstSound: 2.9,
    });
  });

  it('a clip that never reached the reply has no first sound', () => {
    expect(clipTimes({ endedAt: 1000, transcribedAt: 1800 }, 700)).toMatchObject({ whisper: 0.8, firstSound: null });
  });
});

describe('clipTimes, stage by stage', () => {
  const FULL = {
    ...CLIP, heardStartedAt: 1100, heardEngineSeconds: 0.7, heardWhere: 'Google Cloud',
    replyDoneAt: 6000, replyWords: 35,
    sentences: [
      { startedAt: 2800, doneAt: 3200, engine: 'kokoro', where: 'this server', engineSeconds: 0.3 },
      { startedAt: 3000, doneAt: 4200, engine: 'kokoro', where: 'this server', engineSeconds: 1.0 },
    ],
  };

  it('splits hearing into the engine\'s time and the rest (queue, upload, network)', () => {
    expect(clipTimes(FULL, 700)).toMatchObject({ heardEngine: 0.7, heardRest: 0.3, heardWhere: 'Google Cloud' });
  });

  it('gives the model\'s first word, whole reply and words a second', () => {
    // First word 0.5 s after the text went; the reply ran 3.5 s from its first word: 35 words, 10 a second.
    expect(clipTimes(FULL, 700)).toMatchObject({ firstWord: 0.5, reply: 4, wordsPerSecond: 10 });
  });

  it('gives the first sentence\'s voice time split the same way, and the slowest sentence', () => {
    expect(clipTimes(FULL, 700)).toMatchObject({
      voiceEngine: 0.3, voiceRest: 0.1, voiceBy: 'kokoro', voiceWhere: 'this server', sentences: 2,
      slowestSentence: 1.2,
    });
  });

  it('names the slowest of the three stages before the first sound', () => {
    expect(clipTimes(FULL, 700).slowest).toBe('heard');                       // 1.0, 0.8, 0.4
    expect(clipTimes({ ...FULL, firstSentenceAt: 4500, firstAudioAt: 4900 }, 700).slowest).toBe('model');
  });

  it('leaves out what an older server or an unfinished round doesn\'t say', () => {
    expect(clipTimes(CLIP, 700)).toMatchObject({
      heardEngine: null, heardRest: null, reply: null, wordsPerSecond: null, voiceEngine: null, sentences: 0,
    });
  });
});

describe('medianFirstSound', () => {
  it('takes the middle of the clips that got a reply', () => {
    const at = (ms) => ({ ...CLIP, firstAudioAt: 1000 + ms });
    expect(medianFirstSound([at(1000), at(3000), at(2000), { endedAt: 1 }], 0)).toBe(2);
  });

  it('with no replies there is nothing to say', () => {
    expect(medianFirstSound([], 700)).toBeNull();
  });
});
