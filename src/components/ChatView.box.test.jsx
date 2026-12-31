import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import ChatView from './ChatView';

// The message box: one line at rest, its settings behind one button.
const theme = new Proxy({}, { get: () => '' });
const TUTOR = { id: 'p1', name: 'Tutor', description: '', isDefault: true };
const LIB = { id: 'p2', name: 'Librarian', description: '', isDefault: false };
const PIN = { id: 'x', kind: 'page', fileName: 'Harbor.pdf', page: 2, text: 'The keeper.' };
const talk = { speech: { phase: 'off', start: vi.fn() }, status: { ready: true, state: 'ready' }, settings: null };

function Chat({ start = '', ...over }) {
    const [draft, setDraft] = useState(start);
    return <ChatView theme={theme} darkMode={false} effectiveIsMobile={false} messages={[]} isStreaming={false}
        selectedModel="ollama:m" reachable sendMessage={vi.fn()} stopStream={vi.fn()} profiles={[TUTOR, LIB]} profileId="p1"
        setProfile={vi.fn()} scope={{ kind: 'none' }} setScope={vi.fn()} {...over} draft={draft} setDraft={setDraft} />;
}
const box = () => screen.getByRole('textbox', { name: 'Message' });
const settings = () => screen.getByRole('button', { name: /^Chat settings/ });
const type = (text) => fireEvent.change(box(), { target: { value: text } });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the settings button', () => {
    it('hides the choices until it is pressed, and remembers', () => {
        const { unmount } = render(<Chat />);
        expect(screen.queryByTestId('composer-chips')).toBeNull();
        expect(settings()).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(settings());
        expect(settings()).toHaveAttribute('aria-expanded', 'true');
        expect(document.getElementById(settings().getAttribute('aria-controls')))
            .toContainElement(screen.getByRole('button', { name: /Talking to: Tutor/ }));
        unmount();
        render(<Chat />);
        expect(screen.getByRole('button', { name: 'No document' })).toBeInTheDocument();
        fireEvent.click(settings());
        expect(screen.queryByTestId('composer-chips')).toBeNull();
    });

    it('says who answers and what about while closed', () => {
        const { rerender } = render(<Chat />);
        expect(settings()).toHaveAccessibleName('Chat settings: Tutor, no document');
        expect(settings()).toHaveTextContent('Tutor');
        rerender(<Chat profileId="p2" scope={{ kind: 'project', project: { id: 'h', name: 'Harbor' } }} />);
        expect(settings()).toHaveAccessibleName('Chat settings: Librarian, Harbor');
        expect(settings()).toHaveTextContent('Librarian · Harbor');
    });

    it('is not a menu, so the box keeps its own scrolling while it is open', () => {
        render(<Chat />);
        expect(settings()).not.toHaveAttribute('aria-haspopup');
    });

    it('is not there with nothing to set', () => {
        render(<Chat profiles={[]} scope={null} setScope={null} />);
        expect(screen.queryByRole('button', { name: /^Chat settings/ })).toBeNull();
    });

    it('holds the thinking level and the size of the prompt', () => {
        render(<Chat messages={[{ id: 'u', role: 'user', content: 'x'.repeat(4000) }]} numCtx={16384}
            thinking={{ levels: ['off', 'low'], fallback: 'off', choice: null, onChange: vi.fn() }} />);
        expect(screen.queryByTestId('context-meter')).toBeNull();
        fireEvent.click(settings());
        expect(screen.getByTestId('context-meter')).toHaveTextContent('~1.0k / 16k ctx');
        expect(screen.getByRole('button', { name: 'Thinking: Off' })).toBeInTheDocument();
    });
});

describe('what stays in sight while the settings are closed', () => {
    it('a prompt that nearly fills the window', () => {
        render(<Chat messages={[{ id: 'u', role: 'user', content: 'x'.repeat(52000) }]} numCtx={16384} />);
        expect(screen.getByTestId('context-meter')).toHaveTextContent('/ 16k ctx');
    });

    it('a pin', () => {
        render(<Chat pins={[PIN]} />);
        expect(screen.getByText(/Harbor\.pdf/)).toBeInTheDocument();
    });

    it('a profile that was removed, once', () => {
        render(<Chat removedProfile="Old Tom" />);
        expect(screen.getByText(/Old Tom, was removed/)).toBeInTheDocument();
        fireEvent.click(settings());
        expect(screen.getAllByText(/Old Tom, was removed/)).toHaveLength(1);
    });

    it('a project that is no longer there', () => {
        render(<Chat scope={{ kind: 'project', project: { id: 'h', name: null } }} />);
        expect(screen.getByText(/This chat's project is no longer available/)).toBeInTheDocument();
    });
});

describe('on a phone and beside the page', () => {
    for (const narrow of [{ effectiveIsMobile: true }, { compact: true }]) {
        it(`Talk and Send share a place (${Object.keys(narrow)})`, () => {
            render(<Chat {...narrow} talk={talk} />);
            expect(screen.getByRole('button', { name: 'Talk' })).toBeInTheDocument();
            expect(screen.queryByTitle('Send (Enter)')).toBeNull();
            type('Hello');
            expect(screen.queryByRole('button', { name: 'Talk' })).toBeNull();
            expect(screen.getByTitle('Send (Enter)')).toBeEnabled();
        });
    }

    it('a pin can be sent without a word, and Talk stays', () => {
        render(<Chat effectiveIsMobile talk={talk} pins={[PIN]} />);
        expect(screen.getByTitle('Send (Enter)')).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Talk' })).toBeInTheDocument();
    });

    it('Send stays when there is no Talk', () => {
        render(<Chat effectiveIsMobile />);
        expect(screen.getByTitle('Send (Enter)')).toBeDisabled();
    });

    it('the empty line says who is asked, or what about', () => {
        const { rerender } = render(<Chat effectiveIsMobile />);
        expect(box()).toHaveAttribute('placeholder', 'Ask Tutor…');
        rerender(<Chat effectiveIsMobile scope={{ kind: 'project', project: { id: 'h', name: 'Harbor' } }} />);
        expect(box()).toHaveAttribute('placeholder', 'Ask about Harbor…');
        rerender(<Chat effectiveIsMobile scope={{ kind: 'document' }} openDocName="A very long file name.pdf" />);
        expect(box()).toHaveAttribute('placeholder', 'Ask about this document…');
        rerender(<Chat effectiveIsMobile profiles={[]} />);
        expect(box()).toHaveAttribute('placeholder', 'Ask the model…');
    });

    it('gives the whole width to why nothing can be sent', () => {
        const { container } = render(<Chat effectiveIsMobile selectedModel="" />);
        expect(container.querySelector('.chat-line')).toHaveAttribute('data-tall');
        expect(box()).toHaveAttribute('placeholder', 'Pick a model in the sidebar to start.');
    });
});

describe('the line', () => {
    // 20 characters fit beside the buttons; jsdom has no layout of its own.
    beforeEach(() => {
        vi.spyOn(HTMLTextAreaElement.prototype, 'clientHeight', 'get').mockReturnValue(44);
        vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function () {
            return this.value.length > (this.closest('[data-tall]') ? 40 : 20) ? 70 : 44;
        });
    });
    afterEach(() => vi.restoreAllMocks());

    it('moves the text above the buttons once it no longer fits, and back when it is sent', () => {
        const { container } = render(<Chat />);
        const line = container.querySelector('.chat-line'), textarea = box();
        type('Short');
        expect(line).not.toHaveAttribute('data-tall');
        type('Longer than fits beside the');
        expect(line).toHaveAttribute('data-tall');
        type('Short again');                                    // no flipping back and forth while writing
        expect(line).toHaveAttribute('data-tall');
        type('');
        expect(line).not.toHaveAttribute('data-tall');
        expect(box()).toBe(textarea);                           // the same field all along: caret and focus stay
    });

    it('opens tall on a long draft that was left there', () => {
        const { container } = render(<Chat start="A draft from before that is long" />);
        expect(container.querySelector('.chat-line')).toHaveAttribute('data-tall');
    });
});
