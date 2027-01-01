import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../utils/mermaidRenderer', () => ({
  renderDiagram: vi.fn(),
  getLabelMode: vi.fn(() => false),
  subscribeLabelMode: vi.fn(() => () => {}),
  whenLabelModeKnown: vi.fn(() => Promise.resolve(false)),
}));

import { renderDiagram } from '../utils/mermaidRenderer';
import ChatView, { AssistantMarkdown } from './ChatView';

describe('AssistantMarkdown', () => {
  it('keeps the same code-block node while a reply streams', () => {
    const view = (c) => <AssistantMarkdown content={c} darkMode={false} />;
    const { container, rerender } = render(view('```js\nx\n```\n\nPara'));
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    rerender(view('```js\nx\n```\n\nPara more'));
    expect(container.querySelector('pre')).toBe(pre);
  });
  it('draws an SVG the reply holds without a fence, and shows no source as text', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:test/svg');
    URL.revokeObjectURL = vi.fn();
    renderDiagram.mockResolvedValue({ svg: '<svg/>', width: 90, height: 90, covered: true });
    const svg = '<svg viewBox="0 0 9 9"><title>Boats</title>\n  <g>\n\n    <text>Hi</text>\n  </g>\n</svg>';
    const { container } = render(<AssistantMarkdown content={`Here:\n\n${svg}\n\nDone.`} darkMode={false} />);
    expect(await screen.findByRole('img', { name: 'Drawing: Boats' })).toBeTruthy();
    expect(renderDiagram).toHaveBeenCalledWith(expect.objectContaining({ kind: 'svg', text: svg }));
    expect([...container.querySelectorAll('p')].map((el) => el.textContent)).toEqual(['Here:', 'Done.']);
  });
  it('pills inline code only', () => {
    const { container } = render(<AssistantMarkdown content={'Use `a` now.\n\n```js\nx\n```'} darkMode={false} />);
    expect(container.querySelector('p code').className).toContain('rounded');
    expect(container.querySelector('pre code').className).not.toContain('rounded');
  });
});

describe('ChatView — diagrams in replies (rich markdown Task 11)', () => {
  const FIX_TEXT = "Fix the diagram that didn't draw in your last reply.";
  const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', borderSecondary: '', text: '', textSecondary: '', textMuted: '', hover: '' };
  const props = (over = {}) => ({
    theme, darkMode: false, effectiveIsMobile: false, messages: [], isStreaming: false,
    selectedModel: 'ollama:m', reachable: true, sendMessage: vi.fn(async () => ({ sent: true })), stopStream: vi.fn(),
    speakingMessageId: null, speakMessage: vi.fn(), stopSpeaking: vi.fn(), downloadingMessageId: null,
    downloadMessageAudio: vi.fn(), showToast: vi.fn(), pins: [], onRemovePin: vi.fn(), numCtx: null, ...over,
  });
  const SRC = 'flowchart TD\nA-->';
  const fence = (src = SRC) => `Here:\n\n\`\`\`mermaid\n${src}\n\`\`\`\n`;
  const user = (id) => ({ id, role: 'user', content: 'draw' });
  const reply = (id, content, status = 'complete') => ({ id, role: 'assistant', content, status });
  const fixButtons = () => screen.queryAllByRole('button', { name: 'Fix diagram' });
  const failing = () => renderDiagram.mockRejectedValue(Object.assign(new Error('Parse error on line 2'), { kind: 'diagram' }));

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:test/1');
    URL.revokeObjectURL = vi.fn();
    renderDiagram.mockReset();
    failing();
  });

  it('a reply with status streaming waits, even when the chat itself is not streaming', () => {
    render(<ChatView {...props({ messages: [user('u1'), reply('a1', fence(), 'streaming')] })} />);
    expect(screen.getByText('Diagram draws when the reply finishes')).toBeInTheDocument();
    expect(renderDiagram).not.toHaveBeenCalled();
  });

  it('a finished latest reply with a failing diagram offers Fix, which sends the exact text and the details', async () => {
    const sendMessage = vi.fn(async () => ({ sent: true }));
    render(<ChatView {...props({ sendMessage, messages: [user('u1'), reply('a1', fence())] })} />);
    await waitFor(() => expect(fixButtons()).toHaveLength(1));
    fireEvent.click(fixButtons()[0]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [text, atts, options] = sendMessage.mock.calls[0];
    expect(text).toBe(FIX_TEXT);
    expect(atts).toEqual([]);
    expect(options).toEqual({ diagramFix: { source: SRC, error: 'Parse error on line 2' } });
    expect(text).not.toContain('flowchart');
    expect(text).not.toContain('Parse error');
  });

  it('shows no Fix on an older reply, an aborted reply, an errored reply, or while another reply streams', async () => {
    const old = [user('u1'), reply('a1', fence()), user('u2'), reply('a2', 'Plain.')];
    const first = render(<ChatView {...props({ messages: old })} />);
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
    expect(fixButtons()).toHaveLength(0);
    first.unmount();

    for (const status of ['aborted', 'error']) {
      const view = render(<ChatView {...props({ messages: [user('u1'), reply('a1', fence(), status)] })} />);
      await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
      expect(fixButtons()).toHaveLength(0);
      view.unmount();
    }

    render(<ChatView {...props({ isStreaming: true, messages: [user('u1'), reply('a1', fence()), user('u2'), reply('a2', 'Writing', 'streaming')] })} />);
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
    expect(fixButtons()).toHaveLength(0);
  });

  it('keeps the same code-block node when the reply streams a token', () => {
    const msgs = (c) => [user('u1'), reply('a1', c)];
    const { container, rerender } = render(<ChatView {...props({ messages: msgs('```js\nx\n```\n\nPara') })} />);
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    rerender(<ChatView {...props({ messages: msgs('```js\nx\n```\n\nPara more') })} />);
    expect(container.querySelector('pre')).toBe(pre);
  });

  it('cuts a long error to 1000 characters', async () => {
    renderDiagram.mockRejectedValue(Object.assign(new Error('e'.repeat(1500)), { kind: 'diagram' }));
    const sendMessage = vi.fn(async () => ({ sent: true }));
    render(<ChatView {...props({ sendMessage, messages: [user('u1'), reply('a1', fence())] })} />);
    await waitFor(() => expect(fixButtons()).toHaveLength(1));
    fireEvent.click(fixButtons()[0]);
    expect(sendMessage.mock.calls[0][2].diagramFix.error.length).toBeLessThanOrEqual(1000);
  });

  it('a source over 20000 characters still sends the text, with no diagramFix', async () => {
    const sendMessage = vi.fn(async () => ({ sent: true }));
    render(<ChatView {...props({ sendMessage, messages: [user('u1'), reply('a1', fence('flowchart TD\n' + 'A-->B\n'.repeat(4000)))] })} />);
    await waitFor(() => expect(fixButtons()).toHaveLength(1));
    fireEvent.click(fixButtons()[0]);
    expect(sendMessage).toHaveBeenCalledWith(FIX_TEXT, [], {});
  });
});
