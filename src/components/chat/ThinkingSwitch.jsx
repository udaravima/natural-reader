import { Brain } from 'lucide-react';
import ChipMenu from '../ChipMenu';

const LEVELS = {
  off: ['Off', 'Answers straight away'],
  low: ['Low', 'A short think first'],
  medium: ['Medium', 'Takes longer'],
  on: ['On', "The model's own amount"],
  high: ['High', 'Slowest, for hard questions'],
};

/**
 * How much the model thinks before it answers, in the message box. `levels`: what the admin allows, least first, from
 * the server (services/user_defaults.py). `fallback`: the admin's default. `choice`: the person's own pick, or null to
 * follow the default. A pick above what is allowed now shows as the highest allowed level, which is what the server
 * runs it at. Hidden with nothing to choose between, or when the model says it can't think.
 */
export default function ThinkingSwitch({ theme, levels = [], fallback = 'off', choice = null, onChange, modelThinks, short = false }) {
  if (levels.length < 2 || modelThinks === false) return null;
  const value = choice === null ? fallback : levels.includes(choice) ? choice : levels.at(-1);
  const name = LEVELS[value]?.[0] ?? value;
  return (
    <ChipMenu theme={theme} icon={Brain} label={`Thinking: ${name}`} shown={short ? name : `Thinking: ${name}`}
      title="How much the model thinks before it answers" value={value}
      options={levels.map((code) => ({
        code, label: `${LEVELS[code]?.[0] ?? code}${code === fallback ? ' (default)' : ''}`, detail: LEVELS[code]?.[1],
      }))}
      onChange={(code) => onChange(code === fallback ? null : code)} />
  );
}
