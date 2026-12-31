import { STOP, VOICE_BUTTONS, voiceButton } from '../../lib/voiceButtons';
import VoiceCanvas from '../chat/VoiceCanvas';
import { SnapSlider } from '../SnapSlider';

const TILE = 118;       // the widest a preview may be, in pixels
const movementText = (value) => (value ? `${Math.round(value * 100)}%` : 'Still');

/** Settings → Appearance: how a voice looks, on the button that pauses a read-aloud and in Talk, and how much it moves. */
export function ReadAloudLooks({ theme, button, onButton, movement = 1, onMovement, sliderClass }) {
    const chosen = voiceButton(button).id;
    return (
        <div className="flex flex-col gap-3">
            <p className={`text-xs ${theme.textSecondary}`}>On the button that pauses a reply being read aloud, in Talk, and on the Reader’s play button on a phone.</p>
            <div role="radiogroup" aria-label="Voice animation" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {VOICE_BUTTONS.map((design) => {
                    const inside = design.stop === 'in', scale = Math.min(.62, TILE / (design.width + (inside ? STOP : 0)));
                    return (
                        <label key={design.id}
                            className={`flex cursor-pointer flex-col items-center gap-1 overflow-hidden rounded-lg border-2 pb-2 has-focus-visible:outline-3 has-focus-visible:outline-blue-500 ${design.id === chosen ? 'border-blue-500' : theme.border} ${theme.bg}`}>
                            <input type="radio" name="read-aloud-button" className="sr-only" checked={design.id === chosen} onChange={() => onButton(design.id)} />
                            <span aria-hidden="true" className="flex h-24 items-center">
                                <span className="relative" style={{ width: design.width * scale, height: design.height * scale }}>
                                    <VoiceCanvas design={design} colours={theme.voice} movement={movement} scale={scale} />
                                </span>
                                {inside && (
                                    <span className="relative grid place-items-center" style={{ width: STOP * scale, color: (design.own ?? theme.voice)?.icon }}>
                                        <span className="size-2 rounded-[1px] bg-current" />
                                    </span>
                                )}
                            </span>
                            <span className="px-1 text-center text-xs font-semibold">{design.name}</span>
                        </label>
                    );
                })}
            </div>
            <div className={`flex items-center gap-3 p-2 rounded-lg border ${theme.border} ${theme.bgTertiary}`}>
                <span className="text-xs font-semibold">Movement</span>
                <SnapSlider label="Movement of the voice animation" value={movement} min={0} max={1.5} fine={0.05} every={0.25} home={[1]}
                    valueText={movementText} onChange={onMovement} className={sliderClass} />
                <span className={`w-12 text-right text-xs font-bold tabular-nums ${theme.textSecondary}`}>{movementText(movement)}</span>
            </div>
        </div>
    );
}
