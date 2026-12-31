import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ChatView from './ChatView';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', borderSecondary: '', text: '', textSecondary: '', textMuted: '', hover: '' };
const props = (over = {}) => ({
    theme, darkMode: false, effectiveIsMobile: false, isStreaming: false,
    messages: [{ id: 'q', role: 'user', content: 'Hi' }, { id: 'a', role: 'assistant', content: 'A long reply.' }],
    selectedModel: 'ollama:m', availableModels: [{ id: 'ollama:m', name: 'm', capabilities: { thinking: true } }], reachable: true,
    sendMessage: vi.fn(), stopStream: vi.fn(), speakingMessageId: null, speakMessage: vi.fn(), stopSpeaking: vi.fn(),
    chatPaused: false, toggleChatPause: vi.fn(), downloadingMessageId: null, showToast: vi.fn(), ...over,
});
const bubble = () => screen.queryByRole('group', { name: 'Reply being read aloud' });

// The chat settings were left open (ChatView.box.test.jsx has the button that opens them).
beforeEach(() => localStorage.setItem('neural-pdf-chatSettingsOpen', 'true'));
afterEach(() => localStorage.clear());

describe('ChatView: the floating pause for a reply being read aloud', () => {
    it('is there only while a reply is read', () => {
        const { rerender } = render(<ChatView {...props()} />);
        expect(bubble()).toBeNull();
        rerender(<ChatView {...props({ speakingMessageId: 'a' })} />);
        expect(bubble()).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Conversation' })).not.toContainElement(bubble());   // it doesn't scroll away
    });

    it('pauses, resumes on the same button, and stops', () => {
        const p = props({ speakingMessageId: 'a' });
        const { rerender } = render(<ChatView {...p} />);
        const pause = screen.getByRole('button', { name: 'Pause the read-aloud' });
        pause.focus();
        fireEvent.click(pause);
        expect(p.toggleChatPause).toHaveBeenCalledTimes(1);
        rerender(<ChatView {...p} chatPaused />);
        expect(screen.getByRole('button', { name: 'Resume the read-aloud' })).toHaveFocus();
        expect(bubble()).toHaveAttribute('data-paused');       // the bars hold still
        fireEvent.click(screen.getByRole('button', { name: 'Stop the read-aloud' }));
        expect(p.stopSpeaking).toHaveBeenCalledTimes(1);
    });

    it('shows the thinking switch from the selected model', () => {
        const thinking = { levels: ['off', 'low'], fallback: 'off', choice: null, onChange: vi.fn() };
        const { rerender } = render(<ChatView {...props({ thinking })} />);
        expect(screen.getByRole('button', { name: 'Thinking: Off' })).toBeInTheDocument();
        rerender(<ChatView {...props({ thinking, availableModels: [{ id: 'ollama:m', name: 'm', capabilities: { thinking: false } }] })} />);
        expect(screen.queryByRole('button', { name: /^Thinking/ })).toBeNull();
    });
});
