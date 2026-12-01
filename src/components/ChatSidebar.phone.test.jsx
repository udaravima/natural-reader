import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import ChatSidebar from './ChatSidebar';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', borderSecondary: '', text: '', textSecondary: '', textMuted: '', hover: '' };
const session = (id, over = {}) => ({ id, title: `Chat ${id}`, source: 'pg', messageCount: 1, updatedAt: Date.now(), scopeProject: null, ...over });

function mount(sessions) {
    render(<ChatSidebar theme={theme} darkMode={false} effectiveIsMobile={false} sidebarOpen
        selectedModel="" setSelectedModel={vi.fn()} availableModels={[]} inferenceBudget={null} reachable
        refreshModels={vi.fn()} messages={[]} clearHistory={vi.fn()} sessions={sessions} activeSessionId={null}
        events={[]} newSession={vi.fn()} switchToSession={vi.fn()} deleteSession={vi.fn()} renameSession={vi.fn()} />);
}
const rowOf = (title) => screen.getByText(title).closest('div[class*="group"]');

describe('ChatSidebar — phone calls (members-only lines, Task 10)', () => {
    it('marks a phone call with a phone icon', () => {
        // A verified call is the caller's own chat (channel 'phone'); a plain chat has no channel.
        mount([session('a', { channel: 'phone', title: 'Phone call · Front desk' }), session('b', { channel: null })]);
        const icon = within(rowOf('Phone call · Front desk')).getByLabelText('Phone call');
        expect(icon.tagName.toLowerCase()).toBe('svg');
        expect(within(rowOf('Chat b')).queryByLabelText('Phone call')).toBeNull();
    });
});
