// Standalone copy of the Reader voice catalog. settings.test.js checks parity.
export const VOICES = [
    { id: 'af_heart', name: 'Heart (US Female)', group: 'US English', description: 'Warm and caring' },
    { id: 'af_bella', name: 'Bella (US Female)', group: 'US English', description: 'Elegant and refined' },
    { id: 'af_alloy', name: 'Alloy (US Female)', group: 'US English', description: 'Versatile' },
    { id: 'af_aoede', name: 'Aoede (US Female)', group: 'US English', description: 'Expressive' },
    { id: 'af_jessica', name: 'Jessica (US Female)', group: 'US English', description: 'Friendly' },
    { id: 'af_kore', name: 'Kore (US Female)', group: 'US English', description: 'Youthful' },
    { id: 'af_nicole', name: 'Nicole (US Female)', group: 'US English', description: 'Clear and professional' },
    { id: 'af_nova', name: 'Nova (US Female)', group: 'US English', description: 'Bright and dynamic' },
    { id: 'af_river', name: 'River (US Female)', group: 'US English', description: 'Calm and flowing' },
    { id: 'af_sarah', name: 'Sarah (US Female)', group: 'US English', description: 'Natural and sincere' },
    { id: 'af_sky', name: 'Sky (US Female)', group: 'US English', description: 'Light and airy' },
    { id: 'am_michael', name: 'Michael (US Male)', group: 'US English', description: 'Confident and articulate' },
    { id: 'am_adam', name: 'Adam (US Male)', group: 'US English', description: 'Deep' },
    { id: 'am_echo', name: 'Echo (US Male)', group: 'US English', description: 'Resonant' },
    { id: 'am_eric', name: 'Eric (US Male)', group: 'US English', description: 'Conversational' },
    { id: 'am_fenrir', name: 'Fenrir (US Male)', group: 'US English', description: 'Bold and dramatic' },
    { id: 'am_liam', name: 'Liam (US Male)', group: 'US English', description: 'Warm and familiar' },
    { id: 'am_onyx', name: 'Onyx (US Male)', group: 'US English', description: 'Rich and smooth' },
    { id: 'am_puck', name: 'Puck (US Male)', group: 'US English', description: 'Playful' },
    { id: 'am_santa', name: 'Santa (US Male)', group: 'US English', description: 'Cheerful' },
    { id: 'bf_emma', name: 'Emma (UK Female)', group: 'UK English', description: 'Refined' },
    { id: 'bf_alice', name: 'Alice (UK Female)', group: 'UK English', description: 'Gentle' },
    { id: 'bf_isabella', name: 'Isabella (UK Female)', group: 'UK English', description: 'Sophisticated' },
    { id: 'bf_lily', name: 'Lily (UK Female)', group: 'UK English', description: 'Melodic' },
    { id: 'bm_daniel', name: 'Daniel (UK Male)', group: 'UK English', description: 'Polished' },
    { id: 'bm_fable', name: 'Fable (UK Male)', group: 'UK English', description: 'Storytelling' },
    { id: 'bm_george', name: 'George (UK Male)', group: 'UK English', description: 'Authoritative' },
    { id: 'bm_lewis', name: 'Lewis (UK Male)', group: 'UK English', description: 'Thoughtful' },
    { id: 'hf_alpha', name: 'Alpha (Hindi Female)', group: 'Hindi' },
    { id: 'hf_beta', name: 'Beta (Hindi Female)', group: 'Hindi' },
    { id: 'hm_omega', name: 'Omega (Hindi Male)', group: 'Hindi' },
    { id: 'hm_psi', name: 'Psi (Hindi Male)', group: 'Hindi' },
    { id: 'ef_dora', name: 'Dora (Spanish Female)', group: 'Spanish' },
    { id: 'em_alex', name: 'Alex (Spanish Male)', group: 'Spanish' },
    { id: 'em_santa', name: 'Santa (Spanish Male)', group: 'Spanish' },
    { id: 'ff_siwis', name: 'Siwis (French Female)', group: 'French' },
    { id: 'if_sara', name: 'Sara (Italian Female)', group: 'Italian' },
    { id: 'im_nicola', name: 'Nicola (Italian Male)', group: 'Italian' },
    { id: 'pf_dora', name: 'Dora (Portuguese Female)', group: 'Portuguese' },
    { id: 'pm_alex', name: 'Alex (Portuguese Male)', group: 'Portuguese' },
    { id: 'pm_santa', name: 'Santa (Portuguese Male)', group: 'Portuguese' },
    { id: 'jf_alpha', name: 'Alpha (Japanese Female)', group: 'Japanese' },
    { id: 'jf_gongitsune', name: 'Gongitsune (Japanese Female)', group: 'Japanese' },
    { id: 'jf_nezumi', name: 'Nezumi (Japanese Female)', group: 'Japanese' },
    { id: 'jf_tebukuro', name: 'Tebukuro (Japanese Female)', group: 'Japanese' },
    { id: 'jm_kumo', name: 'Kumo (Japanese Male)', group: 'Japanese' },
    { id: 'zf_xiaobei', name: 'Xiaobei (Chinese Female)', group: 'Chinese' },
    { id: 'zf_xiaoni', name: 'Xiaoni (Chinese Female)', group: 'Chinese' },
    { id: 'zf_xiaoxiao', name: 'Xiaoxiao (Chinese Female)', group: 'Chinese' },
    { id: 'zf_xiaoyi', name: 'Xiaoyi (Chinese Female)', group: 'Chinese' },
];

export const DEFAULT_VOICE = 'af_heart';

export function fillVoices(select, selected, compact = false) {
    const groups = new Map();
    for (const { id, name, group, description } of VOICES) {
        if (!groups.has(group)) {
            const section = document.createElement('optgroup');
            section.label = group;
            select.append(section);
            groups.set(group, section);
        }
        const label = compact ? name.split(' (')[0] : name;
        const option = new Option(label, id, false, id === selected);
        option.title = description || name;
        groups.get(group).append(option);
    }
    const hint = document.getElementById('voiceHint');
    if (hint) {
        const update = () => {
            const voice = VOICES.find((v) => v.id === select.value);
            hint.textContent = voice.description || voice.group;
        };
        update();
        select.addEventListener('change', update);
    }
}

export function showSpeed(input, output) {
    const update = () => {
        output.textContent = input.value + '×';
        input.setAttribute('aria-valuetext', input.value + ' times normal speed');
    };
    update();
    input.addEventListener('input', update);
}
