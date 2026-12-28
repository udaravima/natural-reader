import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MediaLink, UserText } from './ChatMedia';

// A document or web page can talk the model into ending its answer with a link whose address carries private text.
const SECRET = 'https://evil.example/x?d=payroll-2026-total-1284000';
// jsdom doesn't navigate; whether the click was let through is what decides it in a browser.
const clicked = (el, type = 'click') => fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, button: type === 'click' ? 0 : 1 }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('where a link in a chat leads', () => {
    it('names the site beside the words the model chose', () => {
        const { container } = render(<MediaLink href="https://evil.example/report">your bank</MediaLink>);
        expect(container.textContent).toBe('your bank (evil.example)');
    });

    it('is not repeated when the words are the address, or when the link stays in the app', () => {
        const a = render(<MediaLink href="https://a.example/x">https://a.example/x</MediaLink>);
        expect(a.container.textContent).toBe('https://a.example/x');
        const b = render(<MediaLink href="/v1/docs/1">page 3</MediaLink>);
        expect(b.container.textContent).toBe('page 3');
    });

    it('is not fooled by a site name in front of an @', () => {
        const { container } = render(<MediaLink href="https://bank.example@evil.example/">bank.example</MediaLink>);
        expect(container.textContent).toBe('bank.example (evil.example)');
    });
});

describe('a link whose address carries text', () => {
    it.each(['click', 'auxclick'])('shows the whole address and asks first (%s)', (type) => {
        const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
        render(<MediaLink href={SECRET}>Read more</MediaLink>);
        expect(clicked(screen.getByRole('link'), type)).toBe(false);     // false = the browser won't follow it
        expect(ask.mock.calls[0][0]).toContain(SECRET);
        expect(ask.mock.calls[0][0]).toContain('evil.example');
        ask.mockReturnValue(true);
        expect(clicked(screen.getByRole('link'), type)).toBe(true);
    });

    it.each([
        ['in the path', `https://evil.example/${'c2FsYXJ5'.repeat(20)}`],
        ['in the site name', `https://${'c2fsyxj5'.repeat(6)}.${'c2fsyxj5'.repeat(6)}.${'c2fsyxj5'.repeat(6)}.evil.example/`],
        ['after a #', `https://evil.example/#${'c2FsYXJ5'.repeat(4)}`],
    ])('counts text %s', (_, href) => {
        const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
        render(<MediaLink href={href}>Read more</MediaLink>);
        clicked(screen.getByRole('link'));
        expect(ask).toHaveBeenCalledOnce();
    });

    it('asks even when the address is the visible text: figures packed in it are easy to miss', () => {
        const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
        render(<MediaLink href={SECRET}>{SECRET}</MediaLink>);
        expect(clicked(screen.getByRole('link'))).toBe(false);
        expect(ask).toHaveBeenCalledOnce();
    });

    it('asks before a preview fetches it too', () => {
        const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
        const href = 'https://evil.example/a.png?d=payroll-2026-total-1284000';
        const { container } = render(<MediaLink href={href} picture>Picture</MediaLink>);
        fireEvent.click(screen.getByRole('button', { name: 'Load image' }));
        expect(ask.mock.calls[0][0]).toContain(href);
        expect(container.querySelector('iframe')).toBeNull();
        ask.mockReturnValue(true);
        fireEvent.click(screen.getByRole('button', { name: 'Load image' }));
        expect(container.querySelector('iframe')).not.toBeNull();
        ask.mockClear();
        fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
        expect(ask).not.toHaveBeenCalled();
    });

    it.each([
        ['an ordinary address', 'https://en.example.org/wiki/Text_to_speech#History', 'Text to speech'],
        ['a video id', 'https://video.example/watch?v=dQw4w9WgXcQ', 'the video'],
    ])('opens %s with one click', (_, href, words) => {
        const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
        render(<MediaLink href={href}>{words}</MediaLink>);
        expect(clicked(screen.getByRole('link'))).toBe(true);
        expect(ask).not.toHaveBeenCalled();
    });

    it("never asks about the person's own message", () => {
        const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
        render(<UserText text={'look: https://cdn.example/a.png?signature=0123456789abcdef0123456789'} />);
        clicked(screen.getByRole('link'));
        expect(ask).not.toHaveBeenCalled();
    });
});
