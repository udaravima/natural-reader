import { Info, Lightbulb, MessageSquareWarning, TriangleAlert, OctagonAlert } from 'lucide-react';
import { CALLOUT_TITLES } from '../../utils/callouts';
import { CALLOUT_PALETTE } from './calloutPalette';

const ICONS = {
  note: Info,
  tip: Lightbulb,
  important: MessageSquareWarning,
  warning: TriangleAlert,
  caution: OctagonAlert,
};

/** One callout box. Extra props (data-block-index, className...) land on the outer element. */
export default function Callout({ type, darkMode, children, className = '', style, ...wrapperProps }) {
  const kind = ICONS[type] ? type : 'note';
  const Icon = ICONS[kind];
  const { color, bg } = CALLOUT_PALETTE[darkMode ? 'dark' : 'light'][kind];
  return (
    <div
      {...wrapperProps}
      data-callout={kind}
      className={`border-l-4 pl-4 pr-3 py-2 my-3 rounded-r-md ${className}`}
      style={{ ...style, borderLeftColor: color, backgroundColor: bg }}
    >
      <div className="flex items-center gap-1.5 font-semibold text-sm mb-1" style={{ color }}>
        <Icon size={16} aria-hidden="true" />
        <span>{CALLOUT_TITLES[kind]}</span>
      </div>
      <div className="callout-body">{children}</div>
    </div>
  );
}
