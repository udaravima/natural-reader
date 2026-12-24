import { Check, Plus } from 'lucide-react';

export default function ChoiceButton({ selected, children, ...props }) {
  const Icon = selected ? Check : Plus;
  return (
    <button type="button" aria-pressed={selected} {...props}
      className={`inline-flex min-h-11 md:min-h-0 py-1.5 items-center gap-1.5 rounded-full border px-3 text-xs font-medium wrap-anywhere text-left disabled:opacity-60 ${selected
        ? 'border-blue-700 bg-blue-700 text-white'
        : 'border-current/30 hover:border-blue-500'}`}>
      <Icon size={14} aria-hidden="true" className="shrink-0" />
      {children}
    </button>
  );
}
