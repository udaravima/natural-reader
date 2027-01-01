import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';

vi.mock('../../utils/mermaidRenderer', () => ({
  renderDiagram: vi.fn(),
  getLabelMode: vi.fn(() => false),
  subscribeLabelMode: vi.fn(() => () => {}),
  whenLabelModeKnown: vi.fn(() => Promise.resolve(false)),
}));

import { renderDiagram } from '../../utils/mermaidRenderer';
import MermaidDiagram from './MermaidDiagram';
import CodeBlock from './CodeBlock';
import { CodeBlockContext } from './CodeBlockContext';

const CODE = 'flowchart TD\nA-->B';
let urlCount;
const drawn = (tag = 'x') => ({ svg: `<svg data-t="${tag}"/>`, width: 100, height: 50 });
const show = (props = {}) => (
  <MermaidDiagram code={CODE} darkMode={false} complete onFixDiagram={null} surface="chat" {...props} />
);

beforeEach(() => {
  urlCount = 0;
  URL.createObjectURL = vi.fn(() => `blob:test/${++urlCount}`);
  URL.revokeObjectURL = vi.fn();
  renderDiagram.mockReset();
  renderDiagram.mockResolvedValue(drawn());
});
afterEach(() => { vi.restoreAllMocks(); });

describe('MermaidDiagram', () => {
  it('waits for a reply that is still being written', () => {
    render(show({ complete: false }));
    expect(screen.getByText('Diagram draws when the reply finishes')).toBeTruthy();
    expect(renderDiagram).not.toHaveBeenCalled();
  });

  it('draws an image from a blob URL with alt text, and puts the svg in the Blob verbatim', async () => {
    const blobs = [];
    URL.createObjectURL = vi.fn((b) => { blobs.push(b); return 'blob:test/a'; });
    const { container } = render(show());
    const img = await waitFor(() => {
      const el = container.querySelector('img');
      expect(el).not.toBeNull();
      return el;
    });
    expect(img.getAttribute('src')).toMatch(/^blob:/);
    expect(img.getAttribute('alt')).toBe('Diagram (flowchart)');
    expect(blobs[0].type).toBe('image/svg+xml');
    expect(await blobs[0].text()).toBe('<svg data-t="x"/>');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('shows the error and source on failure, and Fix sends exactly { source, error }', async () => {
    renderDiagram.mockRejectedValue(Object.assign(new Error('Parse error on line 2'), { kind: 'diagram' }));
    const onFix = vi.fn();
    render(show({ onFixDiagram: onFix }));
    await screen.findByText('Parse error on line 2');
    expect(screen.getByText(/A-->B/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fix diagram' }));
    expect(onFix).toHaveBeenCalledWith({ source: CODE, error: 'Parse error on line 2' });
  });

  describe('which failures offer what', () => {
    const failure = (kind, message) => Object.assign(new Error(message), { kind });

    it('offers Fix diagram, and no Try again, when the diagram itself is rejected', async () => {
      renderDiagram.mockRejectedValue(failure('diagram', 'Parse error on line 2'));
      render(show({ onFixDiagram: vi.fn() }));
      await screen.findByText('Parse error on line 2');
      expect(screen.getByRole('button', { name: 'Fix diagram' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    });

    it.each([
      ['frame', 'The diagram renderer did not start. If the app was just updated, reload the page.'],
      ['timeout', 'The diagram took too long to draw.'],
    ])('offers Try again, never Fix diagram, for a %s failure, on every surface', async (kind, message) => {
      for (const surface of ['reader', 'pdf', 'chat']) {
        renderDiagram.mockReset();
        renderDiagram.mockRejectedValue(failure(kind, message));
        const { unmount } = render(show({ surface, onFixDiagram: surface === 'chat' ? vi.fn() : null }));
        await screen.findByText(message);
        expect(screen.queryByRole('button', { name: 'Fix diagram' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
        unmount();
      }
    });

    it('Try again draws the diagram again, telling the renderer to really retry', async () => {
      renderDiagram.mockRejectedValueOnce(failure('timeout', 'The diagram took too long to draw.'));
      const { container } = render(show());
      await screen.findByText('The diagram took too long to draw.');
      expect(renderDiagram).toHaveBeenCalledTimes(1);
      expect(renderDiagram.mock.calls[0][0].retry).toBeFalsy();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
      expect(renderDiagram).toHaveBeenCalledTimes(2);
      expect(renderDiagram.mock.calls[1][0]).toMatchObject({ text: CODE, retry: true });
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    });

    it('Try again is one-shot: a later theme change draws without retry (the renderer keeps the remembered timeout, see mermaidRenderer.test.js)', async () => {
      renderDiagram.mockRejectedValueOnce(failure('timeout', 'The diagram took too long to draw.'));
      const { container, rerender } = render(show());
      await screen.findByText('The diagram took too long to draw.');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
      expect(renderDiagram.mock.calls[1][0].retry).toBe(true);
      rerender(show({ darkMode: true }));
      await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(3));
      expect(renderDiagram.mock.calls[2][0]).toMatchObject({ theme: 'dark' });
      expect(renderDiagram.mock.calls[2][0].retry).toBeFalsy();
    });
  });

  describe('pre-draw margin', () => {
    let created;
    beforeEach(() => {
      created = [];
      globalThis.IntersectionObserver = class {
        constructor(cb, options) { this.cb = cb; this.options = options; created.push(this); }
        observe() {}
        disconnect() {}
      };
    });
    afterEach(() => { delete globalThis.IntersectionObserver; });

    it('watches relative to the nearest scrolling ancestor, so a scroll box does not clip the 600 px margin', () => {
      const { container } = render(
        <div data-testid="outer" style={{ overflowY: 'auto' }}>
          <div data-testid="inner" style={{ overflowX: 'scroll' }}>
            <div><div data-testid="plain">{show()}</div></div>
          </div>
        </div>,
      );
      expect(created).toHaveLength(1);
      expect(created[0].options.rootMargin).toBe('600px');
      expect(created[0].options.root).toBe(container.querySelector('[data-testid="inner"]'));
      expect(renderDiagram).not.toHaveBeenCalled();
    });

    it('falls back to the viewport when nothing scrolls', () => {
      render(<div>{show()}</div>);
      expect(created[0].options.root ?? null).toBeNull();
    });
  });

  it('has no Fix button without onFixDiagram', async () => {
    renderDiagram.mockRejectedValue(new Error('bad'));
    render(show());
    await screen.findByText('bad');
    expect(screen.queryByRole('button', { name: 'Fix diagram' })).toBeNull();
  });

  it('shows the empty message', async () => {
    renderDiagram.mockRejectedValue(Object.assign(new Error('This diagram is empty.'), { kind: 'diagram' }));
    render(show({ code: '' }));
    await screen.findByText('This diagram is empty.');
  });

  it('draws with the dark theme when darkMode is on', async () => {
    const { rerender } = render(show());
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledWith({ text: CODE, theme: 'default', htmlLabels: false }));
    rerender(show({ darkMode: true }));
    await waitFor(() => expect(renderDiagram).toHaveBeenLastCalledWith({ text: CODE, theme: 'dark', htmlLabels: false }));
  });

  it('drops a stale result: the dark image stays when the light one resolves last', async () => {
    let resolveLight;
    renderDiagram.mockImplementationOnce(() => new Promise((r) => { resolveLight = r; }));
    renderDiagram.mockResolvedValueOnce(drawn('dark'));
    const blobs = [];
    URL.createObjectURL = vi.fn((b) => { blobs.push(b); return `blob:test/${blobs.length}`; });
    const { container, rerender } = render(show());
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(1));
    rerender(show({ darkMode: true }));
    await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
    await act(async () => { resolveLight(drawn('light')); });
    expect(blobs).toHaveLength(1);
    expect(await blobs[0].text()).toContain('dark');
    expect(container.querySelector('img').getAttribute('src')).toBe('blob:test/1');
  });

  it('two identical diagrams both draw; unmounting one revokes only its URL', async () => {
    const { container, rerender } = render(<div>{show()}{show()}</div>);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    const [a, b] = [...container.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(a).not.toBe(b);
    rerender(<div>{show()}</div>);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(container.querySelector('img').getAttribute('src')).toBe(a);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(b);
  });

  it('toggles the source view', async () => {
    render(show());
    await screen.findByRole('img');
    fireEvent.click(screen.getByRole('button', { name: 'Show source' }));
    expect(screen.getByText(/A-->B/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide source' }));
    expect(screen.queryByText(/A-->B/)).toBeNull();
  });

  describe('full size', () => {
    it('opens as an in-page dialog holding an img, never navigates, and closes on Escape with focus back', async () => {
      const open = vi.spyOn(window, 'open').mockImplementation(() => null);
      render(show());
      await screen.findByRole('img');
      const button = screen.getByRole('button', { name: 'Open full size' });
      button.focus();
      fireEvent.click(button);
      const dialog = screen.getByRole('dialog');
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(dialog.querySelector('img')).not.toBeNull();
      expect(dialog.querySelector('img').getAttribute('src')).toMatch(/^blob:/);
      expect(dialog.querySelector('a, iframe, object, embed')).toBeNull();
      expect(open).not.toHaveBeenCalled();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(button);
    });

    it('keeps Close outside the box that scrolls, so panning a wide diagram never moves it away', async () => {
      render(show());
      await screen.findByRole('img');
      fireEvent.click(screen.getByRole('button', { name: 'Open full size' }));
      const dialog = screen.getByRole('dialog');
      const close = within(dialog).getByRole('button', { name: 'Close' });
      const scroller = dialog.querySelector('img').closest('[class*="overflow-"]');
      expect(scroller).not.toBeNull();
      expect(scroller.className).toMatch(/overflow-(auto|scroll|x-auto)/);
      expect(scroller.contains(close)).toBe(false);
      // Both sit in the same panel, Close above the diagram.
      const panel = scroller.parentElement;
      expect(panel.contains(close)).toBe(true);
      expect(close.compareDocumentPosition(scroller) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('puts focus on Close when it opens, and closing on Close or Escape gives focus back to the opener', async () => {
      render(show());
      await screen.findByRole('img');
      const button = screen.getByRole('button', { name: 'Open full size' });
      button.focus();
      fireEvent.click(button);
      const close = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
      expect(document.activeElement).toBe(close);
      fireEvent.click(close);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(button);
    });

    it('closes on a backdrop click but not on a click inside', async () => {
      render(show());
      await screen.findByRole('img');
      fireEvent.click(screen.getByRole('button', { name: 'Open full size' }));
      const dialog = screen.getByRole('dialog');
      fireEvent.click(dialog.querySelector('img'));
      expect(screen.queryByRole('dialog')).not.toBeNull();
      fireEvent.click(dialog);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('is chosen by CodeBlock for mermaid fences, using the reply context', async () => {
    renderDiagram.mockRejectedValue(new Error('nope'));
    const onFix = vi.fn();
    render(
      <CodeBlockContext.Provider value={{ complete: true, onFixDiagram: onFix }}>
        <CodeBlock language="mermaid" code={CODE} darkMode={false} surface="chat" wrapperProps={{ 'data-block-index': 4 }} />
      </CodeBlockContext.Provider>,
    );
    await screen.findByText('nope');
    expect(document.querySelector('[data-block-index="4"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fix diagram' }));
    expect(onFix).toHaveBeenCalledWith({ source: CODE, error: 'nope' });
  });
});

describe('an SVG someone wrote', () => {
  const SVG = '<svg viewBox="0 0 9 9">\n<title>Two boats</title><path d="M0 0"/></svg>';
  const block = (props = {}, context = { complete: true, onFixDiagram: vi.fn() }) => (
    <CodeBlockContext.Provider value={context}>
      <CodeBlock language="svg" code={SVG} darkMode={false} surface="chat" {...props} />
    </CodeBlockContext.Provider>
  );
  const picture = () => screen.findByRole('img', { name: 'Drawing: Two boats' });

  it('is drawn from its own text, named by its title, with its source and full size one tap away', async () => {
    render(block());
    expect(await picture()).toBeTruthy();
    expect(renderDiagram).toHaveBeenCalledWith({ kind: 'svg', text: SVG, theme: 'default', htmlLabels: false });
    fireEvent.click(screen.getByText('Show source'));
    expect(screen.getByText('XML')).toBeTruthy();
    expect(renderDiagram).toHaveBeenCalledTimes(1);   // the source is code, not a second drawing
    fireEvent.click(screen.getByText('Open full size'));
    expect(screen.getByRole('dialog', { name: 'Drawing, full size' })).toBeTruthy();
  });

  it('is drawn when the block is marked as markup and holds nothing else, and a page is left as code', async () => {
    const { rerender } = render(block({ language: 'xml' }));
    expect(await picture()).toBeTruthy();
    rerender(block({ language: 'html', code: `<body>${SVG}</body>` }));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('HTML')).toBeTruthy();
  });

  it('keeps its colours in a dark theme, and gets a light sheet there when it has no background', async () => {
    const { rerender } = render(block({ darkMode: true }));
    expect((await picture()).className).toContain('bg-white');
    expect(renderDiagram).toHaveBeenCalledWith({ kind: 'svg', text: SVG, theme: 'default', htmlLabels: false });
    rerender(block({ darkMode: false }));
    expect((await picture()).className).not.toContain('bg-white');
    renderDiagram.mockResolvedValue({ ...drawn(), covered: true });
    rerender(block({ darkMode: true, code: `${SVG}\n` }));
    await waitFor(() => expect(screen.getByRole('img').className).not.toContain('bg-white'));
  });

  it('waits for the reply, and shows its source with the reason when it cannot be drawn', async () => {
    const { rerender } = render(block({}, { complete: false, onFixDiagram: null }));
    expect(screen.getByText('The drawing appears when the reply finishes')).toBeTruthy();
    expect(renderDiagram).not.toHaveBeenCalled();
    renderDiagram.mockRejectedValue(Object.assign(new Error('The drawing is too large to show.'), { kind: 'diagram' }));
    rerender(block());
    expect((await screen.findByRole('alert')).textContent).toBe('The drawing is too large to show.');
    expect(screen.queryByText('Fix diagram')).toBeNull();   // that asks the model for Mermaid
  });
});
