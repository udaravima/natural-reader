import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';
import { PhonePanel } from './PhonePanel';

const theme = { bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '', hover: '' };
const json = (status, body) => new Response(JSON.stringify(body), { status });
const NONE = { phoneId: '042137', pinSet: false, pinSetAt: null };
const SET = { phoneId: '042137', pinSet: true, pinSetAt: '2026-11-20T10:00:00Z' };
const sentBody = () => JSON.parse(apiFetch.mock.calls.find(([, , , o]) => o?.method === 'PUT')[3].body);

describe('PhonePanel', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it('shows my phone id and whether a PIN is set', async () => {
    apiFetch.mockResolvedValueOnce(json(200, NONE));
    const { unmount } = render(<PhonePanel theme={theme} apiHost="" apiPort="8000" />);
    expect(await screen.findByText('042137')).toBeInTheDocument();      // the leading zero is kept
    expect(screen.getByText('Your phone id')).toBeInTheDocument();
    expect(screen.getByText('On a members-only phone line, key in your phone id, then #, then your PIN, then #.')).toBeInTheDocument();
    expect(screen.queryByText(/PIN set on/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove PIN' })).toBeNull();
    expect(apiFetch).toHaveBeenCalledWith('', '8000', '/v1/auth/me/phone');
    unmount();

    apiFetch.mockResolvedValueOnce(json(200, SET));
    render(<PhonePanel theme={theme} apiHost="" apiPort="8000" />);
    expect(await screen.findByText(/^PIN set on /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change PIN' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove PIN' })).toBeInTheDocument();
  });

  it('sets a PIN once both entries match', async () => {
    apiFetch.mockResolvedValueOnce(json(200, NONE));
    render(<PhonePanel theme={theme} apiHost="" apiPort="8000" />);
    await screen.findByText('042137');
    fireEvent.change(screen.getByLabelText('New PIN'), { target: { value: '1357' } });
    fireEvent.change(screen.getByLabelText('Same PIN again'), { target: { value: '1357' } });
    apiFetch.mockResolvedValueOnce(json(200, SET));
    fireEvent.click(screen.getByRole('button', { name: 'Set PIN' }));
    expect(await screen.findByText(/^PIN set on /)).toBeInTheDocument();
    expect(apiFetch).toHaveBeenLastCalledWith('', '8000', '/v1/auth/me/phone/pin', expect.objectContaining({ method: 'PUT' }));
    expect(sentBody()).toEqual({ pin: '1357' });
    expect(screen.queryByLabelText('New PIN')).toBeNull();     // the entry is cleared, and hidden until "Change PIN"
    expect(document.body.textContent).not.toContain('1357');
  });

  it('sends nothing when the two entries differ', async () => {
    apiFetch.mockResolvedValueOnce(json(200, NONE));
    render(<PhonePanel theme={theme} apiHost="" apiPort="8000" />);
    await screen.findByText('042137');
    fireEvent.change(screen.getByLabelText('New PIN'), { target: { value: '1357' } });
    fireEvent.change(screen.getByLabelText('Same PIN again'), { target: { value: '1358' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set PIN' }));
    expect(await screen.findByText('The two PINs differ.')).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledTimes(1);               // only the first read
  });

  it("shows the server's reason for a weak PIN", async () => {
    apiFetch.mockResolvedValueOnce(json(200, NONE));
    render(<PhonePanel theme={theme} apiHost="" apiPort="8000" />);
    await screen.findByText('042137');
    fireEvent.change(screen.getByLabelText('New PIN'), { target: { value: '0000' } });
    fireEvent.change(screen.getByLabelText('Same PIN again'), { target: { value: '0000' } });
    apiFetch.mockResolvedValueOnce(json(422, { detail: { error: 'pin_weak', message: "Pick a PIN that isn't one digit repeated or a straight run like 1234." } }));
    fireEvent.click(screen.getByRole('button', { name: 'Set PIN' }));
    expect(await screen.findByText("Pick a PIN that isn't one digit repeated or a straight run like 1234.")).toBeInTheDocument();
    expect(screen.queryByText(/^PIN set on /)).toBeNull();
  });

  it('takes digits only, at most eight, and masks them', async () => {
    apiFetch.mockResolvedValueOnce(json(200, NONE));
    render(<PhonePanel theme={theme} apiHost="" apiPort="8000" />);
    await screen.findByText('042137');
    const field = screen.getByLabelText('New PIN');
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    expect(field).toHaveAttribute('autocomplete', 'new-password');
    fireEvent.change(field, { target: { value: '12ab3456789' } });
    expect(field).toHaveValue('12345678');
  });

  it('removes the PIN after asking', async () => {
    apiFetch.mockResolvedValueOnce(json(200, SET));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<PhonePanel theme={theme} apiHost="" apiPort="8000" />);
    await screen.findByText(/^PIN set on /);
    fireEvent.click(screen.getByRole('button', { name: 'Remove PIN' }));
    expect(confirm).toHaveBeenCalledWith("Remove your PIN? Members-only lines won't let you in until you set a new one.");
    expect(apiFetch).toHaveBeenCalledTimes(1);               // "No": nothing sent
    apiFetch.mockResolvedValueOnce(json(200, NONE));
    fireEvent.click(screen.getByRole('button', { name: 'Remove PIN' }));
    await waitFor(() => expect(screen.queryByText(/^PIN set on /)).toBeNull());
    expect(apiFetch).toHaveBeenLastCalledWith('', '8000', '/v1/auth/me/phone/pin', expect.objectContaining({ method: 'DELETE' }));
  });

  it('says so when the id cannot be read', async () => {
    apiFetch.mockResolvedValueOnce(json(500, { detail: 'boom' }));
    render(<PhonePanel theme={theme} apiHost="" apiPort="8000" />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByLabelText('New PIN')).toBeNull();
  });
});
