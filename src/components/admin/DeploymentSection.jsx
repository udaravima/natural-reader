import { useEffect, useMemo } from 'react';
import { useSectionSettings } from '../../hooks/useSectionSettings';
import { zoneOptions } from '../../lib/zoneFormat';
import { SearchableSelect } from '../SearchableList';
import { SettingRow, SectionSaveBar, SourceLine } from './SettingRow';

/**
 * Admin console: Deployment (spec §4.5). The console edits two settings here: the
 * timezone (it decides where a day, and so the token budget's reset, begins) and the
 * diagram label style (rich-markdown spec §6.6), and the step-timings debug switch (no
 * env var: it is flipped here, live, and read once per chat turn or call). Below them,
 * what the server runs with, read-only: those values belong to the deployer's
 * environment, so each says which variable to change. A secret is only ever "set" or
 * "not set"; the server never sends its value.
 */

const TIMEZONE_HELP = "Decides when each day's token budget resets and which day usage counts toward. Changing it moves today's reset once, so someone may get a fresh budget a few hours early or late.";
const ID = 'deployment-timezone';
const DIAGRAM_ID = 'deployment-diagram-labels';
const DIAGRAM_HELP = 'Off draws labels as plain SVG text, which works everywhere. On uses HTML labels, which can wrap long text better but may show blank or cut-off labels on iPhone and in Safari.';
const TIMINGS_ID = 'deployment-step-timings';
const TIMINGS_HELP = 'Writes how long each step of a chat or call took to the server log; no message text. Turn off when done.';
const sectionTitle = 'text-xs font-bold uppercase tracking-wider text-blue-500';

export function DeploymentSection({ theme, apiHost, apiPort, showToast, onDirtyChange, onSaved }) {
  const s = useSectionSettings(apiHost, apiPort, 'deployment');
  const zone = s.value('timezone');
  const htmlLabels = !!s.value('diagram_html_labels');
  const stepTimings = !!s.value('step_timings');
  // Some 400 options: built once per list, so a keystroke elsewhere doesn't re-render them all.
  const options = useMemo(() => zoneOptions(zone).map((z) => ({ value: z, label: z })), [zone]);

  useEffect(() => { onDirtyChange?.(s.dirty); }, [s.dirty, onDirtyChange]);

  const save = async () => {
    if (!(await s.save())) return;
    // The save answered with the zone now in force, which is what the rest of the console should show.
    showToast?.('Saved. The timezone and chat step timings apply from the next request, a call\'s step timings when it hangs up, and diagram labels from the next page load.', 4000);
    onSaved?.(zone);
  };

  return (
    <section className="flex flex-col gap-4" aria-label="Deployment">
      <h2 className={sectionTitle}>Deployment</h2>
      {s.status === 'loading' && <p className={`text-xs ${theme.textMuted}`}>Loading…</p>}
      {s.status === 'failed' && <p className="text-xs text-red-500">Couldn&apos;t load the deployment settings.</p>}
      {s.status === 'ready' && (
        <>
          <div className={`flex flex-col gap-3 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary}`}>
            <SettingRow
              theme={theme} id={ID} label="Timezone" help={TIMEZONE_HELP}
              source={s.source('timezone')} envName={s.envName('timezone')}
              canUseServer={s.canUseServer('timezone')} onUseServer={() => s.useServer('timezone')}
            >
              <SearchableSelect
                theme={theme} findLabel="Find a timezone" options={options}
                id={ID} value={zone} disabled={s.saving}
                onChange={(next) => s.set('timezone', next)}
                aria-describedby={`${ID}-help ${ID}-source`}
                className={`px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} min-h-11 md:min-h-0`}
              />
            </SettingRow>
            <SettingRow
              theme={theme} id={DIAGRAM_ID} label="Diagram labels as HTML" help={DIAGRAM_HELP} warn={htmlLabels} group
              source={s.source('diagram_html_labels')} envName={s.envName('diagram_html_labels')}
              canUseServer={s.canUseServer('diagram_html_labels')} onUseServer={() => s.useServer('diagram_html_labels')}
            >
              <div role="group" aria-labelledby={`${DIAGRAM_ID}-label`} aria-describedby={`${DIAGRAM_ID}-help ${DIAGRAM_ID}-source`}>
                <label className={`flex items-center gap-2 text-xs ${theme.text} cursor-pointer min-h-11 md:min-h-0`}>
                  <input
                    type="checkbox" checked={htmlLabels} disabled={s.saving}
                    onChange={(e) => s.set('diagram_html_labels', e.target.checked)}
                    className="h-3 w-3 accent-blue-500"
                  />
                  Use HTML labels
                </label>
              </div>
            </SettingRow>
            <SettingRow
              theme={theme} id={TIMINGS_ID} label="Step timings" help={TIMINGS_HELP} group warn={stepTimings}
              source={s.source('step_timings')} envName={s.envName('step_timings')}
              // No server setting to go back to (it has no env var): unticking is the way back.
              canUseServer={false}
            >
              <div role="group" aria-labelledby={`${TIMINGS_ID}-label`} aria-describedby={`${TIMINGS_ID}-help ${TIMINGS_ID}-source`}>
                <label className={`flex items-center gap-2 text-xs ${theme.text} cursor-pointer min-h-11 md:min-h-0`}>
                  <input
                    type="checkbox" checked={stepTimings} disabled={s.saving}
                    // Off is the default, so unticking clears the stored value (the row reads "The default.")
                    // rather than storing false.
                    onChange={(e) => (e.target.checked ? s.set('step_timings', true) : s.useServer('step_timings'))}
                    className="h-3 w-3 accent-blue-500"
                  />
                  Log step timings
                </label>
              </div>
            </SettingRow>
            <SectionSaveBar review={s.review} theme={theme} dirty={s.dirty} saving={s.saving} error={s.error} onSave={save} onDiscard={s.discard} />
          </div>

          <div className="flex flex-col gap-2">
            <h3 className={`text-xs font-bold ${theme.text}`}>Server settings (read-only)</h3>
            <ul className={`flex flex-col gap-2 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary}`}>
              {s.info.map((row) => (
                <li key={row.id} data-testid={`info-${row.id}`} className="flex flex-col gap-0.5 text-xs">
                  <div className="flex flex-wrap justify-between gap-x-4">
                    <span className={theme.textMuted}>{row.label}</span>
                    <span className="break-all text-right">{row.value}</span>
                  </div>
                  <span className={`text-[10px] ${theme.textSecondary}`}><SourceLine source={row.source} envName={row.env} /></span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
