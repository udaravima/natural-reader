import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import FloatingTalk from './FloatingTalk';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '' };
const draw = (over = {}) => {
  const speech = { phase: 'listening', muted: false, end: vi.fn(), toggleMute: vi.fn(), cutIn: vi.fn(), send: vi.fn(), ...over };
  render(<FloatingTalk theme={theme} speech={speech} />);
  return speech;
};
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('FloatingTalk', () => {
  it('always says in words that it is listening, with Mute and End beside it', () => {
    const speech = draw();
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    press('Mute');
    press('End');
    expect(speech.toggleMute).toHaveBeenCalledTimes(1);
    expect(speech.end).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('a tap on the drawing sends, or cuts in, as in the chat', () => {
    const speech = draw({ phase: 'hearing' });
    press('Send now');
    expect(speech.send).toHaveBeenCalledTimes(1);
  });

  it('cuts in while muted too, and offers Unmute', () => {
    const speech = draw({ phase: 'speaking', muted: true });
    expect(screen.getByRole('status')).toHaveTextContent('Speaking · Muted');
    press('Interrupt');
    press('Unmute');
    expect(speech.cutIn).toHaveBeenCalledTimes(1);
    expect(speech.toggleMute).toHaveBeenCalledTimes(1);
  });

  // The narration's own keys work on the page around it: Escape there stops the reading.
  it('Escape on it ends the conversation, and nothing under it', () => {
    const under = vi.fn();
    const end = vi.fn();
    render(<div onKeyDown={under}><FloatingTalk theme={theme} speech={{ phase: 'listening', muted: false, end }} /></div>);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Mute' }), { key: 'Escape' });
    expect(end).toHaveBeenCalledTimes(1);
    expect(under).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'Talk' })).toHaveAttribute('data-own-keys');
  });
});
