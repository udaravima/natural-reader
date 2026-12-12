import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ReadingControls from './ReadingControls';
import { followNarration } from './followNarration';

it('changes the chosen reading option without discarding the others', () => {
    const style = { face: 'book', width: '66', spacing: '1.75', follow: true };
    const setStyle = vi.fn();
    const onSpeed = vi.fn();
    render(<ReadingControls theme={{}} reflow style={style} setStyle={setStyle} scale={1.2} speed={1} onSpeed={onSpeed} />);
    fireEvent.change(screen.getByLabelText('Column width'), { target: { value: '48' } });
    expect(setStyle).toHaveBeenCalledWith({ ...style, width: '48' });
    fireEvent.click(screen.getByLabelText(/Follow narration/));
    expect(setStyle).toHaveBeenCalledWith({ ...style, follow: false });
    fireEvent.change(screen.getByLabelText('Playback speed'), { target: { value: '1.25' } });
    expect(onSpeed).toHaveBeenCalledWith(1.25);
});

it('keeps visible sentences steady and scrolls only the document when needed', () => {
    const pane = { getBoundingClientRect: () => ({top: 100, bottom: 600, height: 500}), scrollBy: vi.fn() };
    const line = top => ({closest: () => pane, getBoundingClientRect: () => ({top, bottom: top + 24, height: 24})});
    followNarration(line(300));
    expect(pane.scrollBy).not.toHaveBeenCalled();
    followNarration(line(590));
    expect(pane.scrollBy).toHaveBeenCalledWith(expect.objectContaining({top: 315}));
});
