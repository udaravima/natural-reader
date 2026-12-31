import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import VoiceCanvas from './VoiceCanvas';
import { VOICE_BUTTONS } from '../../lib/voiceButtons';

const VOICE = '#102030', OTHER = '#ff0000';
const colours = { disc: OTHER, dot: OTHER, icon: OTHER, out: VOICE, ink: OTHER, page: OTHER };
const LOOKS = VOICE_BUTTONS.map((design) => [design.name, design]);
let frames, inks, drawings, now;

beforeEach(() => {
  frames = []; inks = new Set(); drawings = 0; now = 1000;
  const gradient = { addColorStop: (_, ink) => inks.add(ink) };
  const context = new Proxy({ canvas: { width: 100, height: 100 } }, {
    get: (own, key) => own[key] ?? (key === 'clearRect' ? () => { drawings += 1; } : /Gradient$/.test(String(key)) ? () => gradient : () => {}),
    set: (own, key, value) => { if (/^(fill|stroke)Style$/.test(key) && typeof value === 'string') inks.add(value); own[key] = value; return true; },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.stubGlobal('requestAnimationFrame', (f) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const play = (seconds) => { for (const end = now + seconds * 1000; now < end && frames.length; now += 16) { const f = frames.shift(); act(() => f(now)); } };
const talk = { phase: 'speaking', muted: false, ear: { current: null }, player: { current: null } };

describe('VoiceCanvas', () => {
  it.each(LOOKS)('%s behind a text is the voice only, in the one colour measured against the text', (_, design) => {
    render(<VoiceCanvas design={design} colours={colours} talk={talk} scale={design.loose.scale} loose />);
    play(1.5);
    const strange = [...inks].filter((ink) => /ff0000|255, ?0, ?0/i.test(ink) || !/102030|16, ?32, ?48/.test(ink));
    expect(inks.size).toBeGreaterThan(0);
    expect(strange).toEqual([]);
  });

  it.each(LOOKS)('%s stops drawing while hidden, and goes on when seen again', (_, design) => {
    const { rerender } = render(<VoiceCanvas design={design} colours={colours} talk={talk} loose />);
    play(1);
    rerender(<VoiceCanvas design={design} colours={colours} talk={talk} loose hidden />);
    play(5);
    expect(frames).toHaveLength(0);
    rerender(<VoiceCanvas design={design} colours={colours} talk={talk} loose />);
    expect(frames).toHaveLength(1);
  });

  it('draws a narration half as often as the screen could, for the battery', () => {
    render(<VoiceCanvas design={VOICE_BUTTONS[0]} colours={colours} alone />);
    play(2);
    expect(drawings).toBeGreaterThan(50);
    expect(drawings).toBeLessThan(70);
  });
});
