import { useId } from 'react';

// Native buttons handle Enter and Space. Arrow keys move within a single tab stop.
export default function SectionTabs({ label, tabs, active, onSelect, theme, children }) {
  const id = useId();
  const move = event => {
    const current = tabs.findIndex(([key]) => key === active);
    const index = {
      ArrowLeft: (current + tabs.length - 1) % tabs.length,
      ArrowRight: (current + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (index === undefined) return;
    event.preventDefault();
    event.currentTarget.querySelectorAll('[role="tab"]')[index].focus();
    onSelect(tabs[index][0]);
  };
  return (
    <>
      <div role="tablist" aria-label={label} onKeyDown={move}
        className={`flex gap-4 border-b overflow-x-auto ${theme.border}`}>
        {tabs.map(([key, title]) => (
          <button key={key} role="tab" id={`${id}-${key}`} aria-controls={id}
            aria-selected={active === key} tabIndex={active === key ? 0 : -1}
            onClick={() => onSelect(key)}
            className={`min-h-11 px-1 border-b-2 text-sm font-semibold focus-visible:outline-offset-[-3px] ${active === key ? 'border-blue-500 text-blue-600' : `border-transparent ${theme.textSecondary}`}`}>
            {title}
          </button>
        ))}
      </div>
      <div id={id} role="tabpanel" aria-labelledby={`${id}-${active}`} className="min-w-0 flex flex-col gap-4">
        {children}
      </div>
    </>
  );
}
