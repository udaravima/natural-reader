import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CodeBlock from './CodeBlock';

afterEach(() => { vi.restoreAllMocks(); });

describe('CodeBlock', () => {
  it('labels the language', () => {
    render(<CodeBlock language="python" code="x" darkMode={false} surface="chat" />);
    expect(screen.getByText('Python')).toBeTruthy();
  });
  it('has no label without a language', () => {
    const { container } = render(<CodeBlock language="" code="x" darkMode={false} surface="chat" />);
    expect(container.querySelector('[data-code-label]')).toBeNull();
  });
  it('copies the exact code', async () => {
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<CodeBlock language="js" code={'a\nb'} darkMode={false} surface="reader" />);
    fireEvent.click(screen.getByRole('button', { name: /copy/i }));
    await waitFor(() => expect(screen.getByText('Copied')).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith('a\nb');
  });
  it('asks for a manual copy without a clipboard', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    render(<CodeBlock language="js" code="a" darkMode={false} surface="pdf" />);
    fireEvent.click(screen.getByRole('button', { name: /copy/i }));
    await waitFor(() => expect(screen.getByText('Press Ctrl+C')).toBeTruthy());
  });
});
