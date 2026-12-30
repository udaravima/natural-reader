import { Languages } from 'lucide-react';
import ChipMenu from '../ChipMenu';

/**
 * The language you speak, one tap away where you speak (spec 2026-11-04-speech-choices-per-person): beside the
 * microphone and in Talk. A chip with the language's name; the menu lists `options` (lib/speech/speaking.js), each
 * with what hears it, and All languages… opens Settings for the rest. It changes the person's Speech language, the
 * same value as Settings → Chat; the next clip goes in it. Hidden when there is nothing to choose but Auto.
 *
 * `autoMeans`: the language Auto is sent as here (Talk sends its window language), shown as "Auto (English)". Without
 * it, an Auto option's `means` (the one language Google's first recognizer hears) shows the same way.
 */
export function SpeakingSwitch({ theme, value, options, onChange, onMore = null, autoMeans = null, className = '' }) {
  if (!options || options.length < 2) return null;
  const current = options.find((o) => o.code === value) ?? options[0];
  // Talk's own language first: Talk sends it on Auto. Else the one language Auto can be heard in, if any.
  const auto = autoMeans ?? current.means;
  const chip = current.code === 'auto' && auto ? `Auto (${auto})` : current.label;
  return (
    <ChipMenu theme={theme} icon={Languages} label={`Speaking: ${chip}`} shown={chip} title="The language you speak"
      value={current.code} options={options} onChange={onChange} className={className}>
      {onMore && ((close) => (
        <button type="button" role="menuitem" onClick={() => { close(); onMore(); }}
          className={`w-full px-4 py-2.5 text-left text-xs font-bold border-t ${theme.border} ${theme.hover} ${theme.textSecondary}`}>
          All languages…
        </button>
      ))}
    </ChipMenu>
  );
}
