/**
 * Admin console: the row every setting shares (admin console v2 spec §3). A label,
 * its help, the control (children), where the value comes from, and a way back to
 * the server's own value, so no screen leaves a setting the admin can't undo.
 * SectionSaveBar is the one Save a section has; rows only draft (useSectionSettings).
 */

const SOURCE_LINE = {
  admin: () => 'Set here.',
  env: (envName) => <>From the server setting <code>{envName}</code>.</>,
  default: () => 'The default.',
};

// Also the source line of a read-only value (the Deployment list), so the wording lives here once.
export function SourceLine({ source, envName }) {
  return <>{(SOURCE_LINE[source] ?? (() => source))(envName)}</>;
}

// `warn`: the help turns amber (the setting is on and has a catch the help names).
// `check`: the Overview check about this setting, whose Open link lands here.
// `group`: the row's control is several (radios, a set of checkboxes), so there is no one control to label.
// The label becomes the group's name instead: the caller wraps its controls in an element with
// aria-labelledby={`${id}-label`}.
export function SettingRow({ theme, id, label, help, warn, source, envName, canUseServer, onUseServer, group, check, children }) {
  const labelClass = `text-xs font-bold ${theme.text}`;
  return (
    <div data-check={check} tabIndex={check && -1} className="flex flex-col gap-1 outline-none">
      {group
        ? <span id={`${id}-label`} className={labelClass}>{label}</span>
        : <label htmlFor={id} className={labelClass}>{label}</label>}
      {help && <p id={`${id}-help`} className={`text-[10px] ${warn ? 'text-amber-600' : theme.textSecondary}`}>{help}</p>}
      {children}
      <div className="flex flex-wrap items-center gap-3 text-[10px]">
        <span id={`${id}-source`} className={theme.textSecondary}>
          <SourceLine source={source} envName={envName} />
        </span>
        {canUseServer && (
          <button
            type="button"
            onClick={onUseServer}
            className="min-h-11 md:min-h-0 underline text-blue-500"
          >
            Use the server setting
          </button>
        )}
      </div>
    </div>
  );
}

// `canSave` false: something on screen is invalid, so Save stays off until it is put right. The bar sticks to the
// bottom of the scrolling area, so a section with long lists never makes anyone scroll down to reach it. The negative
// margins take it to the edges of the card it sits in, which keeps the rows from showing around it.
function reviewValue(value) {
  if (value == null) return 'Server default';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (Array.isArray(value)) return value.map(reviewValue).join(', ') || 'None';
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => `${k} = ${reviewValue(v)}`).join(', ') || 'None';
  return String(value) || 'Empty';
}

export function SectionSaveBar({ review, theme, dirty, saving, error, canSave = true, onSave, onDiscard }) {
  return (
    <div className={`sticky bottom-0 z-10 -mx-3 -mb-3 px-3 py-2 flex flex-col gap-2 rounded-b-lg border-t ${theme.border} ${theme.bgSecondary}`}>
      {review?.length > 0 && <div className="max-h-36 overflow-auto text-xs wrap-anywhere">
        <strong>Review before saving</strong>
        {review.map(({ name, before, after, reset }) => <p key={name}>
          {name.replaceAll('_', ' ')} · {reviewValue(before)} → {reviewValue(after)} {reset && '(server default)'}
        </p>)}
      </div>}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <button
          type="button"
          onClick={onSave}
          disabled={!dirty || saving || !canSave}
          className="min-h-11 md:min-h-0 px-3 py-1 rounded bg-blue-500 text-white font-bold disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        {dirty && (
          <button
            type="button"
            onClick={onDiscard}
            disabled={saving}
            className={`min-h-11 md:min-h-0 underline ${theme.textSecondary} disabled:opacity-40 disabled:no-underline`}
          >
            Discard changes
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
