import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
vi.mock('../utils/mermaidRenderer', () => ({ setLabelMode: vi.fn() }));
import { apiFetch } from '../utils/apiFetch';
import { setLabelMode } from '../utils/mermaidRenderer';
import { useDiagramSettings } from './useDiagramSettings';

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

describe('useDiagramSettings', () => {
  beforeEach(() => vi.clearAllMocks());

  it('turns HTML labels on when the server says so', async () => {
    apiFetch.mockResolvedValue(json(200, { html_labels: true }));
    renderHook(() => useDiagramSettings('', '', true));
    await waitFor(() => expect(setLabelMode).toHaveBeenCalledWith(true));
    expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/settings/diagrams');
  });

  it('draws plain labels when the server says so', async () => {
    apiFetch.mockResolvedValue(json(200, { html_labels: false }));
    renderHook(() => useDiagramSettings('', '', true));
    await waitFor(() => expect(setLabelMode).toHaveBeenCalledWith(false));
  });

  it('falls back to plain labels when the fetch fails', async () => {
    apiFetch.mockRejectedValue(new Error('offline'));
    renderHook(() => useDiagramSettings('', '', true));
    await waitFor(() => expect(setLabelMode).toHaveBeenCalledWith(false));
  });

  it('falls back to plain labels on an error status', async () => {
    apiFetch.mockResolvedValue(json(500, {}));
    renderHook(() => useDiagramSettings('', '', true));
    await waitFor(() => expect(setLabelMode).toHaveBeenCalledWith(false));
  });

  it('asks nothing until the person is signed in, and asks once after', async () => {
    apiFetch.mockResolvedValue(json(200, { html_labels: true }));
    const { rerender } = renderHook(({ on }) => useDiagramSettings('', '', on), { initialProps: { on: false } });
    expect(apiFetch).not.toHaveBeenCalled();
    rerender({ on: true });
    await waitFor(() => expect(setLabelMode).toHaveBeenCalledWith(true));
    rerender({ on: true });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});
