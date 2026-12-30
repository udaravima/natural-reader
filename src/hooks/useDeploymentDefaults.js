import { useEffect, useState } from 'react';
import { apiFetch } from '../utils/apiFetch';
import { resetPersisted } from './usePersistedState';

// The built-in defaults, mirrored from server/services/user_defaults.py; used
// until the deployment's arrive, and when they can't be fetched.
export const BUILT_IN_DEFAULTS = {
    chatAutoTts: false,
    chatTtsMode: 'after-complete',
    selectedVoice: 'af_heart',
    playbackSpeed: 1.0,
    speechLanguage: 'auto',
    think: 'off',
};

const EPOCHS_KEY = 'neural-pdf-defaultEpochs';

// Where a person's own choice is stored, when not under the setting's name. `think` was a browser setting before the
// server owned it, so an old value may still sit under that name: it isn't a choice made in the message box.
const STORED_AS = { think: 'chatThink' };

/**
 * "Apply to everyone": for each setting whose epoch on the server is higher
 * than this browser last applied, drop the user's own choice so the default
 * shows again.
 */
export function applyEpochs(serverEpochs) {
    let local;
    try { local = JSON.parse(localStorage.getItem(EPOCHS_KEY) || '{}') || {}; } catch { local = {}; }
    let changed = false;
    for (const [key, epoch] of Object.entries(serverEpochs || {})) {
        if (!Number.isInteger(epoch) || (local[key] || 0) >= epoch) continue;
        resetPersisted(STORED_AS[key] ?? key);
        local[key] = epoch;
        changed = true;
    }
    if (changed) {
        try { localStorage.setItem(EPOCHS_KEY, JSON.stringify(local)); } catch { /* blocked */ }
    }
}

/**
 * The deployment's defaults for preferences the user hasn't chosen, and `thinkOptions`, the thinking levels a person
 * may pick (none from an older server, which would refuse the pick). Read again when `version` changes.
 */
export function useDeploymentDefaults({ active, apiHost, apiPort, version }) {
    const [values, setValues] = useState(BUILT_IN_DEFAULTS);

    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;
        (async () => {
            try {
                const res = await apiFetch(apiHost, apiPort, '/v1/settings/defaults');
                if (!res.ok) return;
                const data = await res.json();
                if (cancelled) return;
                applyEpochs(data.epochs);
                setValues({ ...BUILT_IN_DEFAULTS, ...(data.values || {}), thinkOptions: data.thinkOptions });
            } catch { /* keep the built-in defaults */ }
        })();
        return () => { cancelled = true; };
    }, [active, apiHost, apiPort, version]);

    return values;
}
