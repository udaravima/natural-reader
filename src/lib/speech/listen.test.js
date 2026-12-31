import { describe, it, expect, vi, beforeEach } from 'vitest';
import { listen } from './listen';

const made = vi.hoisted(() => ({ options: null, vad: null, hook: true, silero: 0.9, starting: null, deaf: false }));
// As vad-web 0.0.31 does it: the first start asks for a stream and then loads its audio module, later ones take a new
// stream, and a library that never started can't be destroyed. `made.starting` holds up, or fails, that first start.
vi.mock('@ricky0123/vad-web', () => ({
  MicVAD: {
    new: vi.fn(async (options) => {
      made.options = options;
      let ready = false;
      const vad = {
        listening: false,
        model: { reset_state: vi.fn(), release: vi.fn(async () => {}) },
        setOptions: vi.fn(),
        start: vi.fn(async () => {
          if (made.deaf || vad.listening) return;
          if (ready) { vad.listening = true; vad.stream = await options.resumeStream(vad.stream); return; }
          vad.stream = await options.getStream();
          await made.starting;
          ready = true;
          vad.listening = true;
        }),
        pause: vi.fn(async () => { vad.listening = false; }),
        destroy: vi.fn(async () => { if (!ready) throw new Error('MicVAD has null stream'); vad.listening = false; }),
      };
      vad.library = { start: vad.start, pause: vad.pause, destroy: vad.destroy };   // listen() puts its own over these
      if (made.hook) {
        // MicVAD keeps its FrameProcessor here, which asks this function for every frame's score
        vad.frameProcessor = { modelProcessFunc: vi.fn(async () => ({ isSpeech: made.silero, notSpeech: 0.1 })) };
      }
      made.vad = vad;
      if (options.startOnLoad !== false) await vad.start();
      return vad;
    }),
  },
}));

/** Every microphone the browser gave, and whether it is still on. */
let given;
const microphone = () => {
  const track = { on: true, stop: () => { track.on = false; }, getSettings: () => ({ autoGainControl: false, echoCancellation: true }) };
  given.push(track);
  return { getTracks: () => [track], getAudioTracks: () => [track] };
};
const getUserMedia = vi.fn();
const on = () => given.map((track) => track.on);
/** The browser asks the person first: answer(true) allows, answer(false) refuses. */
const asking = () => {
  const answers = [];
  getUserMedia.mockImplementation(() => new Promise((allow, refuse) => {
    answers.push((yes) => (yes ? allow(microphone()) : refuse(Object.assign(new Error('no'), { name: 'NotAllowedError' }))));
  }));
  return async (yes = true) => { answers.shift()(yes); await new Promise((done) => { setTimeout(done); }); };
};
beforeEach(() => {
  given = [];
  made.starting = null;
  made.deaf = false;
  getUserMedia.mockReset().mockImplementation(async () => microphone());
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
});

const SETTINGS = {
  vad_start: 0.5, vad_stay: 0.35, min_speech_ms: 250, pre_roll_ms: 300, silence_ms: 700, gate: false, gate_db: 9,
};
const GATED = { ...SETTINGS, gate: true };
const frames = (score, count) => {
  for (let i = 0; i < count; i += 1) made.options.onFrameProcessed({ isSpeech: score });
};
/** A 32 ms frame `db` dBFS loud, through the score function the VAD now calls. */
const at = (db) => new Float32Array(512).fill(10 ** (db / 20));
const scored = async (db, count = 3) => {
  let probs;
  for (let i = 0; i < count; i += 1) probs = await made.vad.frameProcessor.modelProcessFunc(at(db));
  return probs.isSpeech;
};

const onSound = vi.fn();
const onSpeechEnded = vi.fn();
let mic;
beforeEach(async () => {
  made.hook = true;
  made.silero = 0.9;
  onSound.mockClear();
  onSpeechEnded.mockClear();
  mic = await listen({ settings: SETTINGS, onSound, onSpeechEnded });
});

describe('listen', () => {
  it('listens with the server\'s settings, from files served by this app', () => {
    expect(made.options).toMatchObject({
      model: 'v5', positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 250,
      preSpeechPadMs: 300, redemptionMs: 700, baseAssetPath: '/vad/', onnxWASMBasePath: '/vad/',
    });
  });

  // Silero's memory dulls it to the next short word: a real "stop" fired 8 times in 25 without this, and 24 with it.
  it('clears the model\'s memory once a silence has lasted as long as the one that ends a turn', () => {
    frames(0.9, 10);
    frames(0.1, 20);
    expect(made.vad.model.reset_state).not.toHaveBeenCalled();
    frames(0.1, 1);
    expect(made.vad.model.reset_state).toHaveBeenCalledTimes(1);
  });

  it('clears it once per silence, however long', () => {
    frames(0.1, 200);
    expect(made.vad.model.reset_state).toHaveBeenCalledTimes(1);
  });

  it('speech starts the count again', () => {
    frames(0.1, 20);
    frames(0.9, 1);
    frames(0.1, 20);
    expect(made.vad.model.reset_state).not.toHaveBeenCalled();
    frames(0.1, 1);
    frames(0.9, 1);
    frames(0.1, 21);
    expect(made.vad.model.reset_state).toHaveBeenCalledTimes(2);
  });

  it('a score between the two thresholds isn\'t silence', () => {
    frames(0.4, 50);
    expect(made.vad.model.reset_state).not.toHaveBeenCalled();
  });

  // The library forgets a half-heard turn when it is muted and says nothing: a reply paused for it would stay silent.
  it('muting in the middle of a turn says that turn came to nothing', async () => {
    const onSpeechFailed = vi.fn();
    mic = await listen({ settings: SETTINGS, onSpeechFailed });
    await mic.start();
    await mic.pause();
    expect(made.vad.library.pause).toHaveBeenCalledTimes(1);
    expect(onSpeechFailed).not.toHaveBeenCalled();       // nobody was speaking
    await mic.start();
    made.options.onSpeechRealStart();
    await mic.pause();
    expect(onSpeechFailed).toHaveBeenCalledTimes(1);
    await mic.pause();
    expect(onSpeechFailed).toHaveBeenCalledTimes(1);
  });

  // A recording light left on is a privacy failure, and so is "Listening" with the microphone closed. What the person
  // asked for last is what counts, however long the browser takes.
  describe('the microphone', () => {
    it('is asked for by start, not by loading the library', async () => {
      expect(getUserMedia).not.toHaveBeenCalled();
      await mic.start();
      expect(on()).toEqual([true]);
      expect(made.vad.listening).toBe(true);
      await mic.pause();
      expect(on()).toEqual([false]);
      await mic.start();
      expect(on()).toEqual([false, true]);
      await mic.destroy();
      expect(on()).toEqual([false, false]);
    });

    it('is closed when the library then fails to start, and the failure is told', async () => {
      const failure = new Error('Unable to load a worklet module');
      made.starting = Promise.reject(failure);
      await expect(mic.start()).rejects.toBe(failure);
      expect(on()).toEqual([false]);
    });

    it.each(['pause', 'destroy'])('is closed as it arrives after %s', async (way) => {
      const answer = asking();
      const started = mic.start();
      const left = mic[way]();
      await answer();
      await Promise.all([started, left]);
      expect(on()).toEqual([false]);
      expect(made.vad.listening).toBe(false);
    });

    it('is one and the same after Unmute, Mute and Unmute while the browser asks', async () => {
      await mic.start();
      await mic.pause();
      const answer = asking();
      const first = mic.start();
      await mic.pause();
      const second = mic.start();
      await answer();
      await Promise.all([first, second]);
      expect(on()).toEqual([false, true]);
      expect(made.vad.listening).toBe(true);
    });

    it('muted and unmuted while the library starts, is a new one: the first is closed already', async () => {
      let loaded;
      made.starting = new Promise((done) => { loaded = done; });
      const first = mic.start();
      await vi.waitFor(() => expect(on()).toEqual([true]));
      await mic.pause();
      expect(on()).toEqual([false]);
      const second = mic.start();
      loaded();
      await Promise.all([first, second]);
      expect(on()).toEqual([false, true]);
      expect(made.vad.listening).toBe(true);
    });

    it.each([['the first time', 0], ['on Unmute', 1]])('refused %s, is asked for again by the next Unmute', async (_, before) => {
      if (before) { await mic.start(); await mic.pause(); }
      const answer = asking();
      const refused = expect(mic.start()).rejects.toMatchObject({ name: 'NotAllowedError' });
      await answer(false);
      await refused;
      expect(made.vad.listening).toBe(false);
      const again = mic.start();
      await answer();
      await again;
      expect(on().at(-1)).toBe(true);
      expect(made.vad.listening).toBe(true);
    });

    it('a library that takes the start and does nothing is a failure, not "Listening"', async () => {
      made.deaf = true;
      await expect(mic.start()).rejects.toThrow();
      expect(on()).toEqual([false]);
    });

    it('never opened, leaves without the library\'s own goodbye, which needs one', async () => {
      await mic.destroy();
      expect(made.vad.library.destroy).not.toHaveBeenCalled();
      expect(made.vad.model.release).toHaveBeenCalled();
    });
  });

  it('hands over every frame of sound, for the drawing to move with', () => {
    const frame = new Float32Array(512).fill(0.5);
    made.options.onFrameProcessed({ isSpeech: 0.9 }, frame);
    expect(onSound.mock.calls).toEqual([[frame]]);
  });
});

describe('listen, in a room with other voices', () => {
  it('asks for the microphone with the browser\'s own processing, as Talk always has, unless the person changed it', async () => {
    await mic.start();
    await mic.pause();
    await mic.start();
    for (const [constraints] of getUserMedia.mock.calls) {
      expect(constraints.audio).toEqual({
        channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      });
    }
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  // Automatic gain turns a far voice up whenever the person goes quiet: the moment a turn should end.
  it('asks for what the person chose in Settings, Talk', async () => {
    const chosen = await listen({ settings: { ...SETTINGS, auto_gain: false, noise_suppression: false, echo_cancellation: false } });
    await chosen.start();
    expect(getUserMedia.mock.calls.at(-1)[0].audio).toEqual({
      channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    });
  });

  it('says what the browser actually applied, which a phone may not', async () => {
    expect(mic.applied()).toBe(null);
    await mic.start();
    expect(mic.applied()).toEqual({ autoGainControl: false, echoCancellation: true });
  });

  /** A turn of the person's at `db`, ended; Whisper accepts it as speech unless `accepted` is false. */
  const aTurn = async (db = -22, { accepted = true } = {}) => {
    made.options.onSpeechRealStart();
    await scored(db, 30);
    made.options.onSpeechEnd(new Float32Array(1));
    const [, learn] = onSpeechEnded.mock.calls.at(-1);
    if (accepted) learn();
  };

  it('the gate is off unless it is switched on: every voice counts', async () => {
    await aTurn();
    expect(await scored(-45)).toBe(0.9);
  });

  it('switched on, a voice well below the person\'s last turn scores as silence', async () => {
    await listen({ settings: GATED, onSpeechEnded });
    await aTurn();
    expect(await scored(-35)).toBe(0);
  });

  it('a turn teaches the gate only once Whisper accepts it as speech', async () => {
    await listen({ settings: GATED, onSpeechEnded });
    await aTurn(-22, { accepted: false });
    expect(await scored(-45)).toBe(0.9);
    await aTurn();
    expect(await scored(-45)).toBe(0);
  });

  it('in a turn, the bar is that turn\'s own level: sitting back, the softer words still count', async () => {
    await listen({ settings: GATED, onSpeechEnded });
    await aTurn(-22);
    await scored(-60, 30);   // the room between turns
    made.options.onSpeechRealStart();
    await scored(-28, 30);
    expect(await scored(-36)).toBe(0.9);
    made.options.onSpeechEnd(new Float32Array(1));
    expect(await scored(-36)).toBe(0);   // between turns, the last accepted turn's level: -22 still
  });

  it('a server without the settings listens as before, every voice counting', async () => {
    const { gate: _, gate_db: __, ...older } = SETTINGS;
    await listen({ settings: older, onSpeechEnded });
    await aTurn();
    expect(await scored(-45)).toBe(0.9);
  });

  it('a library without the hook still listens, ungated, and says why once', async () => {
    made.hook = false;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ungated = await listen({ settings: SETTINGS });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(ungated.endTurn).toBeTypeOf('function');
    warn.mockRestore();
  });
});

describe('endTurn: Send, while the person is talking', () => {
  it('ends the turn on the next frame: silence, and a silence one frame long', async () => {
    made.options.onSpeechRealStart();
    mic.endTurn();
    expect(made.vad.setOptions).toHaveBeenCalledWith({ redemptionMs: 32 });
    expect(await scored(-22)).toBe(0);
  });

  it('then listens as before, and the turn is sent as usual', async () => {
    made.options.onSpeechRealStart();
    mic.endTurn();
    const audio = new Float32Array(16);
    made.options.onSpeechEnd(audio);
    expect(made.vad.setOptions).toHaveBeenLastCalledWith({ redemptionMs: 700 });
    expect(onSpeechEnded).toHaveBeenCalledWith(audio, expect.any(Function));
    expect(await scored(-22)).toBe(0.9);
  });

  it('a turn too short to count still restores the silence', async () => {
    made.options.onSpeechRealStart();
    mic.endTurn();
    made.options.onVADMisfire();
    expect(made.vad.setOptions).toHaveBeenLastCalledWith({ redemptionMs: 700 });
  });

  it('does nothing when no turn has started: nothing would end it, and the microphone would stay deaf', async () => {
    mic.endTurn();
    expect(made.vad.setOptions).not.toHaveBeenCalled();
    expect(await scored(-22)).toBe(0.9);
  });
});
