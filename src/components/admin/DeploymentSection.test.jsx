import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { DeploymentSection } from './DeploymentSection';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';

const theme = { bg: '', bgSecondary: '', border: '', text: '', textSecondary: '', textMuted: '' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

const tz = (over = {}) => ({ value: 'UTC', source: 'default', env: 'TZ', fallback: 'UTC', fallback_source: 'default', ...over });
const dl = (over = {}) => ({ value: false, source: 'default', env: 'DIAGRAM_HTML_LABELS', fallback: false, fallback_source: 'default', ...over });
const st = (over = {}) => ({ value: false, source: 'default', env: null, fallback: false, fallback_source: 'default', ...over });
const view = (timezone = tz(), info = [], diagram = dl(), timings = st()) => ({ settings: { timezone, diagram_html_labels: diagram, step_timings: timings }, info });

const INFO = [
  { id: 'provider:cloud', label: 'Provider cloud', value: 'openai · https://llm.example.com/v1', env: 'INFERENCE_CLOUD_URL', source: 'env' },
  { id: 'embedding_model', label: 'Embedding model', value: 'nomic-embed-text', env: null, source: 'default' },
  { id: 'session_secret', label: 'Session secret', value: 'set', env: 'SESSION_SECRET', source: 'env' },
  { id: 'oidc_client_secret', label: 'OIDC client secret', value: 'not set', env: 'OIDC_CLIENT_SECRET', source: 'default' },
];

function mount({ initial = view(tz(), INFO), put, props = {} } = {}) {
  const onDirtyChange = vi.fn();
  const onSaved = vi.fn();
  const showToast = vi.fn();
  apiFetch.mockImplementation(async (host, port, path, opts) => {
    if (path !== '/v1/admin/settings/deployment') return json(404, {});
    if (opts?.method === 'PUT') return put ? put(opts) : json(200, initial);
    return json(200, initial);
  });
  render(
    <DeploymentSection theme={theme} apiHost="" apiPort="" showToast={showToast}
      onDirtyChange={onDirtyChange} onSaved={onSaved} {...props} />,
  );
  return { onDirtyChange, onSaved, showToast };
}

const puts = () => apiFetch.mock.calls.filter(([, , , o]) => o?.method === 'PUT');
const zoneSelect = () => screen.findByLabelText('Timezone');
const chooseZone = async (zone) => {
  fireEvent.click(await zoneSelect());
  fireEvent.click(screen.getByRole('option', { name: zone }));
};

describe('DeploymentSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves a chosen zone and reports unsaved changes until then', async () => {
    const saved = view(tz({ value: 'Asia/Colombo', source: 'admin' }), INFO);
    const { onDirtyChange, onSaved, showToast } = mount({ put: () => json(200, saved) });
    await chooseZone('Asia/Colombo');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Asia/Colombo'));
    expect(JSON.parse(puts()[0][3].body)).toEqual({ changes: { timezone: 'Asia/Colombo' } });
    expect(document.getElementById('deployment-timezone-source')).toHaveTextContent('Set here.');
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('The timezone and chat step timings apply from the next request, a call\'s step timings when it hangs up'), expect.any(Number));
  });

  it('explains the timezone and ties the help and source to the control', async () => {
    mount();
    const select = await zoneSelect();
    expect(document.getElementById('deployment-timezone-help')).toHaveTextContent(
      "Decides when each day's token budget resets and which day usage counts toward. Changing it moves today's reset once, so someone may get a fresh budget a few hours early or late.",
    );
    expect(select).toHaveAttribute('aria-describedby', 'deployment-timezone-help deployment-timezone-source');
  });

  it('goes back to the server setting', async () => {
    const stored = view(tz({ value: 'Asia/Colombo', source: 'admin', fallback: 'Europe/Paris', fallback_source: 'env' }), INFO);
    const { onSaved } = mount({ initial: stored, put: () => json(200, view(tz({ value: 'Europe/Paris', source: 'env' }), INFO)) });
    await zoneSelect();
    fireEvent.click(screen.getByRole('button', { name: 'Use the server setting' }));
    expect(screen.getByLabelText('Timezone')).toHaveValue('Europe/Paris');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(JSON.parse(puts()[0][3].body)).toEqual({ changes: { timezone: null } });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Europe/Paris'));
  });

  it('shows a refused save inline', async () => {
    const { onSaved, onDirtyChange } = mount({ put: () => json(400, { detail: 'Unknown timezone.' }) });
    await chooseZone('Asia/Colombo');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unknown timezone.');
    expect(onSaved).not.toHaveBeenCalled();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it('lists the read-only values with their source, and secrets only as set or not set', async () => {
    mount();
    expect(await screen.findByText('Server settings (read-only)')).toBeInTheDocument();
    const cloud = screen.getByTestId('info-provider:cloud');
    expect(within(cloud).getByText('Provider cloud')).toBeInTheDocument();
    expect(within(cloud).getByText('openai · https://llm.example.com/v1')).toBeInTheDocument();
    expect(cloud).toHaveTextContent('From the server setting INFERENCE_CLOUD_URL.');
    expect(cloud.querySelector('code')).toHaveTextContent('INFERENCE_CLOUD_URL');
    expect(screen.getByTestId('info-embedding_model')).toHaveTextContent('The default.');
    expect(within(screen.getByTestId('info-session_secret')).getByText('set')).toBeInTheDocument();
    expect(within(screen.getByTestId('info-oidc_client_secret')).getByText('not set')).toBeInTheDocument();
  });

  it('says so when the settings cannot be loaded', async () => {
    apiFetch.mockResolvedValue(json(500, {}));
    render(<DeploymentSection theme={theme} apiHost="" apiPort="" showToast={vi.fn()} onDirtyChange={vi.fn()} onSaved={vi.fn()} />);
    expect(await screen.findByText("Couldn't load the deployment settings.")).toBeInTheDocument();
  });

  describe('diagram labels', () => {
    const HELP = 'Off draws labels as plain SVG text, which works everywhere. On uses HTML labels, which can wrap long text better but may show blank or cut-off labels on iPhone and in Safari.';
    const help = () => document.getElementById('deployment-diagram-labels-help');
    const source = () => document.getElementById('deployment-diagram-labels-source');

    it('shows the label and the help', async () => {
      mount();
      expect(await screen.findByText('Diagram labels as HTML')).toBeInTheDocument();
      expect(help()).toHaveTextContent(HELP);
      expect(screen.getByRole('checkbox', { name: 'Use HTML labels' })).not.toBeChecked();
      expect(help()).not.toHaveClass('text-amber-600');
    });

    it('turns the help amber when the switch is on, and saves the choice', async () => {
      mount({ put: () => json(200, view(tz(), INFO, dl({ value: true, source: 'admin' }))) });
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Use HTML labels' }));
      expect(help()).toHaveClass('text-amber-600');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(JSON.parse(puts()[0][3].body)).toEqual({ changes: { diagram_html_labels: true } });
      await waitFor(() => expect(source()).toHaveTextContent('Set here.'));
    });

    it('names the server setting when the value comes from it', async () => {
      mount({ initial: view(tz(), INFO, dl({ value: true, source: 'env', fallback: true, fallback_source: 'env' })) });
      expect(await screen.findByRole('checkbox', { name: 'Use HTML labels' })).toBeChecked();
      expect(source()).toHaveTextContent('From the server setting DIAGRAM_HTML_LABELS');
      expect(help()).toHaveClass('text-amber-600');
    });

    it('goes back to the server setting', async () => {
      mount({
        initial: view(tz(), INFO, dl({ value: true, source: 'admin', fallback: false })),
        put: () => json(200, view(tz(), INFO, dl())),
      });
      await screen.findByRole('checkbox', { name: 'Use HTML labels' });
      fireEvent.click(screen.getByRole('button', { name: 'Use the server setting' }));
      expect(screen.getByRole('checkbox', { name: 'Use HTML labels' })).not.toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(JSON.parse(puts()[0][3].body)).toEqual({ changes: { diagram_html_labels: null } });
    });
  });

  describe('step timings', () => {
    const HELP = 'Writes how long each step of a chat or call took to the server log; no message text. Turn off when done.';
    const box = () => screen.findByRole('checkbox', { name: 'Log step timings' });
    const source = () => document.getElementById('deployment-step-timings-source');

    it('shows the switch off, with its help, as the default', async () => {
      mount();
      expect(await box()).not.toBeChecked();
      expect(screen.getByText('Step timings')).toBeInTheDocument();
      expect(document.getElementById('deployment-step-timings-help')).toHaveTextContent(HELP);
      expect(source()).toHaveTextContent('The default.');
    });

    it('saves the switch on and shows the saved state', async () => {
      const { onDirtyChange } = mount({ put: () => json(200, view(tz(), INFO, dl(), st({ value: true, source: 'admin' }))) });
      fireEvent.click(await box());
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(JSON.parse(puts()[0][3].body)).toEqual({ changes: { step_timings: true } });
      await waitFor(() => expect(source()).toHaveTextContent('Set here.'));
      expect(await box()).toBeChecked();
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
    });

    it('shows a saved switch as on and turns it off by clearing it, back to the default', async () => {
      mount({
        initial: view(tz(), INFO, dl(), st({ value: true, source: 'admin' })),
        put: () => json(200, view(tz(), INFO, dl(), st())),
      });
      fireEvent.click(await box());
      expect(source()).toHaveTextContent('The default.');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(puts()).toHaveLength(1));
      expect(JSON.parse(puts()[0][3].body)).toEqual({ changes: { step_timings: null } });
      await waitFor(async () => expect(await box()).not.toBeChecked());
      expect(source()).toHaveTextContent('The default.');
    });

    it('ticked and unticked again before a save has nothing to save', async () => {
      const { onDirtyChange } = mount();
      fireEvent.click(await box());
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
      fireEvent.click(await box());
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
      expect(source()).toHaveTextContent('The default.');
    });

    it('a switch stored as off (before this fix) can be ticked and unticked back to the default', async () => {
      mount({ initial: view(tz(), INFO, dl(), st({ value: false, source: 'admin' })) });
      expect(await box()).not.toBeChecked();
      expect(source()).toHaveTextContent('Set here.');
      fireEvent.click(await box());
      fireEvent.click(await box());
      expect(source()).toHaveTextContent('The default.');
    });

    it('has no way back to a server setting it does not have, and turns its help amber while on', async () => {
      const help = () => document.getElementById('deployment-step-timings-help');
      mount({ initial: view(tz(), INFO, dl(), st({ value: true, source: 'admin' })) });
      expect(await box()).toBeChecked();
      expect(help()).toHaveClass('text-amber-600');
      expect(screen.queryByRole('button', { name: 'Use the server setting' })).toBeNull();
      fireEvent.click(await box());
      expect(help()).not.toHaveClass('text-amber-600');
    });
  });
});
