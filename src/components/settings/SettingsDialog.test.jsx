import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { apiFetch } from '../../utils/apiFetch';

vi.mock('../../utils/apiFetch', () => ({
  apiFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })),
}));

import SettingsDialog from './SettingsDialog';

const theme = {
  bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '',
  textSecondary: '', textMuted: '', hover: '',
};

const bags = (over = {}) => ({
  theme, tab: 'voice', onTab: vi.fn(), onClose: vi.fn(),
  voiceSettings: {
    selectedVoice: 'af_bella', setSelectedVoice: vi.fn(), playbackSpeed: 1.0, setPlaybackSpeed: vi.fn(),
    volume: 1, setVolume: vi.fn(), isLocalhost: true, setIsLocalhost: vi.fn(),
    requestTimeout: 30, setRequestTimeout: vi.fn(), unlimitedBatchTimeout: false, setUnlimitedBatchTimeout: vi.fn(),
    isPreviewingVoice: false, previewVoice: vi.fn(), stopVoicePreview: vi.fn(), clearCache: vi.fn(),
  },
  chatSettings: {
    chatTtsMode: 'streaming', setChatTtsMode: vi.fn(),
    chatAutoTts: true, setChatAutoTts: vi.fn(), inferenceByModel: {}, setInferenceByModel: vi.fn(),
    availableModels: [], selectedModel: '',
  },
  connectionSettings: {
    apiHost: '', setApiHost: vi.fn(), apiPort: '8000', setApiPort: vi.fn(),
    backendAvailable: true,
  },
  appearanceSettings: {
    darkMode: false, setDarkMode: vi.fn(), layoutMode: 'auto', setLayoutMode: vi.fn(),
    mobileBreakpoint: 768, setMobileBreakpoint: vi.fn(),
    showHeaderControlsOnMobile: false, setShowHeaderControlsOnMobile: vi.fn(),
  },
  accountProps: { apiHost: '', apiPort: '8000', user: { email: 'me@x.io' } },
  ...over,
});

describe('SettingsDialog — a dialog over the current view', () => {
  it('renders nothing while closed', () => {
    const { container } = render(<SettingsDialog {...bags({ tab: null })} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows which release is running at its foot, with the copyright the deployment set', () => {
    render(<SettingsDialog {...bags()} appIdentity={{ name: 'Acme Docs', tagline: 't', copyright: '© 2026 Example Org' }} />);
    expect(screen.getByText(/^Acme Docs \d+\.\d+\.\d+ · © 2026 Example Org$/)).toBeInTheDocument();
  });

  it('is a modal dialog with one tab per section, and no Profile tab without a profile', () => {
    render(<SettingsDialog {...bags()} />);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getAllByRole('tab').map((t) => t.textContent))
      .toEqual(['Voice & reading', 'Chat', 'Phone', 'Appearance', 'Connection', 'Access tokens']);
    expect(screen.getByRole('tab', { name: 'Voice & reading' })).toHaveAttribute('aria-selected', 'true');
  });

  // Talk is behind the `talk` role: someone who can't talk has no Talk settings to change.
  it('has a Talk tab after Chat for someone who may talk, and none for anyone else', () => {
    const talkSettings = { defaults: { silence_ms: 700 }, choices: {}, setChoices: vi.fn() };
    render(<SettingsDialog {...bags({ tab: 'talk', talkSettings })} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent))
      .toEqual(['Voice & reading', 'Chat', 'Talk', 'Phone', 'Appearance', 'Connection', 'Access tokens']);
    expect(screen.getByRole('slider', { name: 'Pause that ends your turn' })).toBeInTheDocument();
  });

  it('shows the Profile tab first when given a profile panel', () => {
    render(<SettingsDialog {...bags({ tab: 'profile', profile: <p>my profile</p> })} />);
    expect(screen.getAllByRole('tab')[0]).toHaveTextContent('Profile');
    expect(screen.getByText('my profile')).toBeInTheDocument();
  });

  it('a tab click and the arrow keys switch sections', () => {
    const onTab = vi.fn();
    render(<SettingsDialog {...bags({ onTab })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Chat' }));
    expect(onTab).toHaveBeenLastCalledWith('chat');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Voice & reading' }), { key: 'ArrowDown' });
    expect(onTab).toHaveBeenLastCalledWith('chat');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Voice & reading' }), { key: 'ArrowUp' });
    expect(onTab).toHaveBeenLastCalledWith('tokens');
  });

  it('Escape, the close button and the backdrop close it; a click inside does not', () => {
    const onClose = vi.fn();
    const { container } = render(<SettingsDialog {...bags({ onClose })} />);
    fireEvent.mouseDown(screen.getByLabelText('Speed'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText('Speed'), { key: 'Escape' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Close settings' })[0]);
    fireEvent.mouseDown(container.firstChild);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('a click on blank space inside keeps focus in the dialog', () => {
    render(<SettingsDialog {...bags()} />);
    const box = screen.getByRole('dialog');
    expect(box).toHaveAttribute('tabindex', '-1');
    box.focus();
    expect(document.activeElement).toBe(box);
  });

  it('gives focus back to what opened it', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { rerender } = render(<SettingsDialog {...bags()} />);
    expect(document.activeElement).toHaveTextContent('Voice & reading');
    rerender(<SettingsDialog {...bags({ tab: null })} />);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('dragging the speed calls setPlaybackSpeed', () => {
    const b = bags();
    const setPlaybackSpeed = vi.fn();
    b.voiceSettings.setPlaybackSpeed = setPlaybackSpeed;
    render(<SettingsDialog {...b} />);
    const slider = screen.getByLabelText(/speed/i);
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '1.5' } });
    expect(setPlaybackSpeed).toHaveBeenCalledWith(1.5);
  });

  // The owner, 2026-11-04: a slider that moves linearly but is pulled onto round values, with nothing else around it.
  // Kokoro refuses a speed outside 0.5 to 2.0 (kokoro_onnx raises ValueError).
  it('the speed is a slider from 0.5× to 2× that lands on round values, showing the value and nothing more', () => {
    const b = bags();
    b.voiceSettings.playbackSpeed = 1.25;
    const setPlaybackSpeed = vi.fn();
    b.voiceSettings.setPlaybackSpeed = setPlaybackSpeed;
    render(<SettingsDialog {...b} />);
    const slider = screen.getByRole('slider', { name: 'Speed' });
    expect(slider).toHaveAttribute('min', '0.5');
    expect(slider).toHaveAttribute('max', '2');
    expect(screen.getByText('1.25×')).toBeInTheDocument();
    expect(screen.queryByText('1.5×')).not.toBeInTheDocument();   // no marks under it
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '1.14' } });
    expect(setPlaybackSpeed).toHaveBeenLastCalledWith(1.15);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(setPlaybackSpeed).toHaveBeenLastCalledWith(1.3);
  });

  it('the volume lands on 5% steps too', () => {
    const b = bags();
    const setVolume = vi.fn();
    b.voiceSettings.volume = 0.5;
    b.voiceSettings.setVolume = setVolume;
    render(<SettingsDialog {...b} />);
    const slider = screen.getByRole('slider', { name: 'Volume' });
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '0.71' } });
    expect(setVolume).toHaveBeenLastCalledWith(0.7);
  });

  it('toggling dark mode calls setDarkMode', () => {
    const b = bags({ tab: 'appearance' });
    const setDarkMode = vi.fn();
    b.appearanceSettings.setDarkMode = setDarkMode;
    render(<SettingsDialog {...b} />);
    fireEvent.click(screen.getByLabelText(/dark mode/i));
    expect(setDarkMode).toHaveBeenCalled();
  });

  it("edits the chosen model's context window via the model selector", () => {
    const setInferenceByModel = vi.fn();
    const b = bags({ tab: 'chat' });
    b.chatSettings = {
      ...b.chatSettings,
      availableModels: [{ id: 'ollama:m1', provider: 'ollama', kind: 'ollama', name: 'm1', capabilities: {} },
        { id: 'ollama:m2', provider: 'ollama', kind: 'ollama', name: 'm2', capabilities: {} }],
      selectedModel: 'ollama:m1',
      inferenceByModel: { 'ollama:m1': {}, 'ollama:m2': {} }, setInferenceByModel,
    };
    render(<SettingsDialog {...b} />);
    // The config picker defaults to the active model (m1).
    expect(screen.getByLabelText(/configuring model/i)).toHaveValue('ollama:m1');
    fireEvent.change(screen.getByLabelText(/context window/i), { target: { value: '8192' } });
    expect(setInferenceByModel).toHaveBeenCalled();
  });

  it('renders the Phone panel (id and PIN) for everyone, even without account props', async () => {
    apiFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ phoneId: '042137', pinSet: false, pinSetAt: null }) });
    render(<SettingsDialog {...bags({ tab: 'phone', accountProps: undefined })} />);
    expect(await screen.findByText('042137')).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledWith('', '8000', '/v1/auth/me/phone');
  });

  it('renders the Account panel (PAT management) in the Access tokens tab', async () => {
    render(<SettingsDialog {...bags({ tab: 'tokens' })} />);
    expect(await screen.findByPlaceholderText(/token name/i)).toBeInTheDocument();
  });
});

describe('SettingsDialog — provider-aware inference settings', () => {
  const models = [
    { id: 'local:m1', provider: 'local', kind: 'ollama', name: 'm1', capabilities: { thinking: false } },
    { id: 'cloud:x', provider: 'cloud', kind: 'openai', name: 'x', capabilities: { thinking: true } },
  ];
  it('has no inference-source or Ollama host fields (Local mode is gone)', () => {
    render(<SettingsDialog {...bags({ tab: 'chat' })} />);
    expect(screen.queryByText(/inference source/i)).toBeNull();
    expect(screen.queryByLabelText(/ollama host/i)).toBeNull();
  });
  it('shows a disabled "(unavailable)" option for the config picker when the saved model has no matching option', () => {
    const b = bags({ tab: 'chat' });
    b.chatSettings = { ...b.chatSettings, availableModels: models, selectedModel: 'local:missing' };
    render(<SettingsDialog {...b} />);
    const select = screen.getByLabelText(/configuring model/i);
    expect(select).toHaveValue('local:missing');
    expect(screen.getByText('local:missing (unavailable)')).toBeInTheDocument();
  });

  it('shows context size and keep-alive only for Ollama models, thinking only when supported', () => {
    const b = bags({ tab: 'chat' });
    b.chatSettings = { ...b.chatSettings, availableModels: models, selectedModel: 'cloud:x' };
    render(<SettingsDialog {...b} />);
    expect(screen.queryByLabelText(/context window/i)).toBeNull();
    expect(screen.queryByLabelText(/keep model warm/i)).toBeNull();
    expect(screen.getByLabelText(/thinking/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/configuring model/i), { target: { value: 'local:m1' } });
    expect(screen.getByLabelText(/context window/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/thinking/i)).toBeNull();
  });
});

describe('SettingsDialog — deployment limits (v2.4 Task F)', () => {
  const model = {
    id: 'ollama:gemma4', provider: 'ollama', kind: 'ollama', name: 'gemma4', capabilities: {},
    limits: { numCtxMax: 16384, keepAliveMaxS: 1800 },
  };

  it('offers only what the server will honour and shows a saved value above it as capped', () => {
    const b = bags({ tab: 'chat' });
    b.chatSettings = { ...b.chatSettings, availableModels: [model], selectedModel: 'ollama:gemma4',
      inferenceByModel: { 'ollama:gemma4': { numCtx: 65536, keepAlive: -1 } } };
    render(<SettingsDialog {...b} />);
    const ctx = screen.getByLabelText('Context window');
    expect([...ctx.options].map((o) => o.value)).not.toContain('32768');
    expect(ctx.value).toBe('16384');
    const ka = screen.getByLabelText('Keep model warm');
    expect([...ka.options].map((o) => o.value)).not.toContain('-1');
    expect(ka.value).toBe('30m');
  });
});

describe('SettingsDialog — the context size the server will use (admin console v2, Task 8)', () => {
  const local = (contextSize) => ({
    id: 'ollama:gemma4', provider: 'ollama', kind: 'ollama', name: 'gemma4', capabilities: {},
    limits: { numCtxMax: 32768, keepAliveMaxS: null },
    ...(contextSize ? { context_size: contextSize } : {}),
  });
  const open = (model, stored = {}) => {
    const b = bags({ tab: 'chat' });
    b.chatSettings = { ...b.chatSettings, availableModels: [model], selectedModel: model.id,
      inferenceByModel: { [model.id]: stored } };
    render(<SettingsDialog {...b} />);
    return b;
  };

  it('disables the row and says the admin set it when the size is fixed, keeping the stored value', () => {
    const b = open(local({ fixed: 16384, auto: 16384 }), { numCtx: 8192 });
    const ctx = screen.getByLabelText('Context window');
    expect(ctx).toBeDisabled();
    expect(screen.getByText('Set by your admin: 16,384 tokens.')).toBeInTheDocument();
    expect(ctx).toHaveAccessibleDescription('Set by your admin: 16,384 tokens.');
    expect(b.chatSettings.setInferenceByModel).not.toHaveBeenCalled();
  });

  it('a locked row shows the admin\'s size, not the stored one, and saving another knob keeps the stored 8192 (P13)', () => {
    const b = open(local({ fixed: 12288, auto: 16384 }), { numCtx: 8192 });
    const ctx = screen.getByLabelText('Context window');
    expect(ctx).toBeDisabled();
    expect(ctx.options[ctx.selectedIndex].textContent).toBe('12,288');
    expect(screen.getByText('Set by your admin: 12,288 tokens.')).toBeInTheDocument();
    expect(b.chatSettings.setInferenceByModel).not.toHaveBeenCalled();
    // another knob saves through the same per-model patch: the stored context value rides along untouched
    fireEvent.change(screen.getByLabelText('Max reply tokens'), { target: { value: '1024' } });
    const update = b.chatSettings.setInferenceByModel.mock.calls.at(-1)[0];
    const next = typeof update === 'function' ? update({ 'ollama:gemma4': { numCtx: 8192 } }) : update;
    expect(next['ollama:gemma4']).toMatchObject({ numCtx: 8192, numPredict: 1024 });
  });

  it('a locked row with no stored value shows the admin\'s size too, never "Auto"', () => {
    open(local({ fixed: 20000, auto: 16384 }));
    const ctx = screen.getByLabelText('Context window');
    expect(ctx.options[ctx.selectedIndex].textContent).toBe('20,000');
  });

  it('formats a larger fixed size with a thousands separator', () => {
    open(local({ fixed: 32768, auto: 16384 }));
    expect(screen.getByText('Set by your admin: 32,768 tokens.')).toBeInTheDocument();
  });

  it('names the size Auto resolves to when nothing is fixed, and the row stays usable', () => {
    open(local({ fixed: null, auto: 16384 }));
    const ctx = screen.getByLabelText('Context window');
    expect(ctx).not.toBeDisabled();
    expect([...ctx.options].find((o) => o.value === 'auto').textContent).toBe('Auto (16,384 on this server)');
    expect(screen.queryByText(/Set by your admin/)).toBeNull();
  });

  it('leaves the row as it was for a model without context_size', () => {
    open(local(null));
    const ctx = screen.getByLabelText('Context window');
    expect(ctx).not.toBeDisabled();
    expect([...ctx.options].find((o) => o.value === 'auto').textContent).toBe('Auto');
    expect(screen.queryByText(/Set by your admin/)).toBeNull();
  });

  describe('Speech language', () => {
    afterEach(() => apiFetch.mockImplementation(async () => ({ ok: true, status: 200, json: async () => [] })));
    const STATUS = { enabled: true, ready: true, languages: [{ code: 'sv', name: 'Swedish' }, { code: 'de', name: 'German' }] };
    const answerStatus = (body, ok = true) => {
      apiFetch.mockImplementation(async (h, p, path) => (
        path === '/v1/speech/status'
          ? { ok, status: ok ? 200 : 500, json: async () => body }
          : { ok: true, status: 200, json: async () => [] }));
    };
    const chat = (over = {}) => {
      const b = bags({ tab: 'chat' });
      b.chatSettings = { ...b.chatSettings, speechLanguage: 'auto', setSpeechLanguage: vi.fn(), apiHost: '', apiPort: '', canChat: true, ...over };
      return b;
    };

    it('says when Google reads the chat\'s replies, and that the voice here still reads documents', async () => {
      apiFetch.mockImplementation(async (h, p, path) => (path === '/v1/chat/voice'
        ? { ok: true, json: async () => ({ engine: 'google', voice: 'Kore', where: 'Google Cloud' }) }
        : { ok: false, status: 404, json: async () => ({}) }));
      render(<SettingsDialog {...chat()} />);
      expect(await screen.findByText(/Replies and Talk are read by Google's voice Kore/)).toBeTruthy();
      expect(screen.getByText(/still reads documents/)).toBeTruthy();
    });

    // Spec 2026-11-04-speech-choices, Part 3: each person picks Google's reply voice, after hearing it.
    const GOOGLE = { engine: 'google', voice: 'Kore', where: 'Google Cloud', voices: ['Kore', 'Puck', 'Zephyr'] };
    const googleAnswers = () => {
      apiFetch.mockImplementation(async (h, p, path, opts) => {
        if (path === '/v1/chat/voice' && opts?.method === 'POST') return { ok: true, json: async () => ({ audio_base64: 'UklGRg==' }) };
        if (path === '/v1/chat/voice') return { ok: true, json: async () => GOOGLE };
        return { ok: false, status: 404, json: async () => ({}) };
      });
    };
    const posts = () => apiFetch.mock.calls.filter(([, , path, o]) => path === '/v1/chat/voice' && o?.method === 'POST');

    it('offers Google\'s voices only when Google reads the replies, the admin\'s as Default', async () => {
      googleAnswers();
      const setGoogleVoice = vi.fn();
      render(<SettingsDialog {...chat({ googleVoice: '', setGoogleVoice })} />);
      const select = await screen.findByRole('combobox', { name: 'Reply voice' });
      expect([...select.options].map((o) => o.textContent)).toEqual(['Default (Kore)', 'Kore', 'Puck', 'Zephyr']);
      fireEvent.change(select, { target: { value: 'Puck' } });
      expect(setGoogleVoice).toHaveBeenCalledWith('Puck');
    });

    it('Hear it plays a sample, and a second tap doesn\'t ask Google again', async () => {
      const { resetVoiceSamplesForTests } = await import('../../lib/speech/voiceSample');
      resetVoiceSamplesForTests();
      googleAnswers();
      URL.createObjectURL = vi.fn(() => 'blob:sample');
      const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(async () => {});
      render(<SettingsDialog {...chat({ googleVoice: 'Puck', setGoogleVoice: vi.fn(), playbackSpeed: 1.1 })} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Hear Puck' }));
      await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
      act(() => { play.mock.contexts[0].onended(); });   // the sample plays to its end (a tap meanwhile stops it)
      fireEvent.click(screen.getByRole('button', { name: 'Hear Puck' }));
      await waitFor(() => expect(play).toHaveBeenCalledTimes(2));
      expect(posts()).toHaveLength(1);
      const body = JSON.parse(posts()[0][3].body);
      expect([body.google_voice, body.speed]).toEqual(['Puck', 1.1]);
      expect(body.text).toMatch(/ආයුබෝවන්/);
      play.mockRestore();
    });

    it('with Chirp, says Google reads the replies and offers the same Reply voices', async () => {
      apiFetch.mockImplementation(async (h, p, path) => (path === '/v1/chat/voice'
        ? { ok: true, json: async () => ({ ...GOOGLE, engine: 'chirp' }) }
        : { ok: false, status: 404, json: async () => ({}) }));
      render(<SettingsDialog {...chat({ googleVoice: '', setGoogleVoice: vi.fn() })} />);
      expect(await screen.findByText(/Replies and Talk are read by Google's voice Kore/)).toBeTruthy();
      const select = await screen.findByRole('combobox', { name: 'Reply voice' });
      expect([...select.options].map((o) => o.textContent)).toEqual(['Default (Kore)', 'Kore', 'Puck', 'Zephyr']);
    });

    // Spec 2026-11-18-chirp-voice: each person may pick the English accent too.
    const ACCENTS = [{ code: 'en-US', label: 'American English' }, { code: 'en-GB', label: 'British English' },
      { code: 'en-IN', label: 'Indian English' }, { code: 'en-AU', label: 'Australian English' }];
    const accentAnswers = () => {
      apiFetch.mockImplementation(async (h, p, path, opts) => {
        if (path === '/v1/chat/voice' && opts?.method === 'POST') return { ok: true, json: async () => ({ audio_base64: 'UklGRg==' }) };
        if (path === '/v1/chat/voice') return { ok: true, json: async () => ({ ...GOOGLE, engine: 'chirp', accent: 'en-IN', accents: ACCENTS }) };
        return { ok: false, status: 404, json: async () => ({}) };
      });
    };

    it('offers the English accents with the admin\'s as Default, and keeps the person\'s pick', async () => {
      accentAnswers();
      const setGoogleAccent = vi.fn();
      render(<SettingsDialog {...chat({ googleVoice: '', setGoogleVoice: vi.fn(), googleAccent: '', setGoogleAccent })} />);
      const select = await screen.findByRole('combobox', { name: 'Reply accent' });
      expect([...select.options].map((o) => o.textContent)).toEqual(
        ['Default (Indian English)', 'American English', 'British English', 'Indian English', 'Australian English']);
      fireEvent.change(select, { target: { value: 'en-GB' } });
      expect(setGoogleAccent).toHaveBeenCalledWith('en-GB');
    });

    it('Hear it plays the sample in the person\'s accent', async () => {
      const { resetVoiceSamplesForTests } = await import('../../lib/speech/voiceSample');
      resetVoiceSamplesForTests();
      accentAnswers();
      URL.createObjectURL = vi.fn(() => 'blob:sample');
      const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(async () => {});
      render(<SettingsDialog {...chat({ googleVoice: 'Puck', setGoogleVoice: vi.fn(), googleAccent: 'en-AU', setGoogleAccent: vi.fn() })} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Hear Puck' }));
      await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
      const body = JSON.parse(posts()[0][3].body);
      expect([body.google_voice, body.google_accent]).toEqual(['Puck', 'en-AU']);
      play.mockRestore();
    });

    it('says nothing of the kind with Kokoro', async () => {
      apiFetch.mockImplementation(async (h, p, path) => (path === '/v1/chat/voice'
        ? { ok: true, json: async () => ({ engine: 'kokoro', voice: null, where: 'this server' }) }
        : { ok: false, status: 404, json: async () => ({}) }));
      render(<SettingsDialog {...chat()} />);
      await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/chat/voice'));
      expect(screen.queryByText(/read by Google/)).toBeNull();
    });

    it('says what the speech model is made for', async () => {
      apiFetch.mockImplementation(async (h, p, path) => (path === '/v1/speech/status'
        ? { ok: true, json: async () => ({ ...STATUS, model_languages: ['Sinhala'] }) }
        : { ok: false, status: 404, json: async () => ({}) }));
      render(<SettingsDialog {...chat()} />);
      expect(await screen.findByText(/speech model is made for Sinhala/)).toBeTruthy();
    });

    it('says when Auto hears only one language, instead of promising to detect it', async () => {
      apiFetch.mockImplementation(async (h, p, path) => (path === '/v1/speech/status'
        ? { ok: true, json: async () => ({ ...STATUS, model_languages: ['Sinhala', 'Tamil', 'English'], auto_hears: 'Sinhala' }) }
        : { ok: false, status: 404, json: async () => ({}) }));
      render(<SettingsDialog {...chat()} />);
      const select = await screen.findByRole('combobox', { name: 'Speech language' });
      expect(select.options[0].textContent).toBe('Auto (Sinhala on this server)');
      expect(screen.getByText(/Auto hears only Sinhala: pick the language you speak/)).toBeTruthy();
      expect(screen.queryByText(/speech model is made for/)).toBeNull();
    });

    it('says nothing about a model made for every language', async () => {
      apiFetch.mockImplementation(async (h, p, path) => (path === '/v1/speech/status'
        ? { ok: true, json: async () => ({ ...STATUS, model_languages: [] }) }
        : { ok: false, status: 404, json: async () => ({}) }));
      render(<SettingsDialog {...chat()} />);
      await screen.findByRole('combobox', { name: 'Speech language' });
      expect(screen.queryByText(/speech model is made for/)).toBeNull();
    });

    it('shows Auto first, then the status languages by name', async () => {
      answerStatus(STATUS);
      render(<SettingsDialog {...chat()} />);
      const select = await screen.findByRole('combobox', { name: 'Speech language' });
      expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/speech/status');
      expect([...select.options].map((o) => o.textContent)).toEqual(['Auto (detect the language)', 'German', 'Swedish']);
      expect(select.value).toBe('auto');
    });

    it('choosing a language sets it', async () => {
      answerStatus(STATUS);
      const b = chat();
      render(<SettingsDialog {...b} />);
      fireEvent.change(await screen.findByRole('combobox', { name: 'Speech language' }), { target: { value: 'sv' } });
      expect(b.chatSettings.setSpeechLanguage).toHaveBeenCalledWith('sv');
    });

    it('a stored value the engine no longer offers shows as Auto', async () => {
      answerStatus(STATUS);
      render(<SettingsDialog {...chat({ speechLanguage: 'xx' })} />);
      expect((await screen.findByRole('combobox', { name: 'Speech language' })).value).toBe('auto');
    });

    it('is hidden while voice input is off', async () => {
      answerStatus({ ...STATUS, enabled: false });
      render(<SettingsDialog {...chat()} />);
      await waitFor(() => expect(apiFetch).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByRole('combobox', { name: 'Speech language' })).toBeNull();
      expect(screen.getByLabelText(/configuring model/i)).toBeInTheDocument();
    });

    it('without chat access makes no status call and shows no row', async () => {
      answerStatus(STATUS);
      apiFetch.mockClear();
      render(<SettingsDialog {...chat({ canChat: false })} />);
      await act(async () => {});
      expect(apiFetch.mock.calls.filter((c) => c[2] === '/v1/speech/status')).toHaveLength(0);
      expect(screen.queryByRole('combobox', { name: 'Speech language' })).toBeNull();
    });

    it('a failed status fetch hides the row and does not break the tab', async () => {
      apiFetch.mockImplementation(async (h, p, path) => {
        if (path === '/v1/speech/status') throw new Error('down');
        return { ok: true, status: 200, json: async () => [] };
      });
      render(<SettingsDialog {...chat()} />);
      await act(async () => {});
      expect(screen.queryByRole('combobox', { name: 'Speech language' })).toBeNull();
      expect(screen.getByLabelText(/configuring model/i)).toBeInTheDocument();
    });
  });
});
