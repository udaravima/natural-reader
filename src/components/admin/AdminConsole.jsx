import { ActivitySection } from './ActivitySection';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../utils/apiFetch';
import { revealWhileLoading } from '../../lib/reveal';
import { DeploymentSection } from './DeploymentSection';
import { AssistantProfileSection } from './AssistantProfileSection';
import { ChatOptionsSection } from './ChatOptionsSection';
import { DefaultsSection } from './DefaultsSection';
import { DocumentsSection } from './DocumentsSection';
import { ModelsSection } from './ModelsSection';
import { AdminProjectsSection } from './AdminProjectsSection';
import { OverviewSection } from './OverviewSection';
import { PhoneLinesSection } from './PhoneLinesSection';
import { CallsSection } from './CallsSection';
import { PeopleSection } from './PeopleSection';
import { UsageSection } from './UsageSection';
import { ConsoleShell } from './ConsoleShell';
import ProjectPage from '../projects/ProjectPage';

/**
 * Full-height admin console (spec §3): a section list and one section at a
 * time, shaped like the Settings window. Visual language mirrors
 * AdminPanel/AccountPanel (tiny text, list rows, underline buttons).
 *
 * All rails are server-side; this UI only hides/disables affordances
 * cosmetically (self-row hides Disable / Delete and disables the admin
 * capability checkbox, so an admin can't lock themselves out).
 */

const SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'people', group: 'Access', label: 'People' },
  { id: 'projects', group: 'Access', label: 'Projects' },
  { id: 'phone', group: 'Access', label: 'Phone lines' },
  { id: 'calls', group: 'Access', label: 'Calls' },
  { id: 'models', group: 'AI & content', label: 'Models' },
  { id: 'documents', group: 'AI & content', label: 'Documents' },
  { id: 'chat', group: 'AI & content', label: 'Chat' },
  { id: 'defaults', group: 'AI & content', label: 'Defaults for users' },
  { id: 'usage', group: 'Operations', label: 'Usage' },
  { id: 'activity', group: 'Operations', label: 'Activity log' },
  { id: 'deployment', group: 'Operations', label: 'Deployment' },
];

export function AdminConsole({ theme, apiHost, apiPort, currentUserId, onBack, leaveRef, showToast, openSection = null, onSectionOpened }) {
  const [active, setActive] = useState('overview');
  // A section that edits reports unsaved changes through onDirtyChange;
  // every completed navigation starts clean.
  // The Chat tab holds two sections, so each reports separately and the tab is dirty if either is.
  const [dirty, setDirty] = useState(false);
  const [profileDirty, setProfileDirty] = useState(false);
  const [defaultsDirty, setDefaultsDirty] = useState(false);
  const [openProjectId, setOpenProjectId] = useState(null);
  const [check, setCheck] = useState(null);   // the Overview check whose Open link was pressed
  const [previewVersion, setPreviewVersion] = useState(0);  // bumped when a chat option changed what the assistant's rules say

  // The deployment's timezone, loaded once: People shows dates in it. A Save in Deployment updates it.
  const [zone, setZone] = useState('UTC');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(apiHost, apiPort, '/v1/admin/settings/deployment');
        if (!res.ok) return;
        const value = (await res.json()).settings?.timezone?.value;
        if (!cancelled && typeof value === 'string' && value) setZone(value);
      } catch { /* dates then read in UTC, which is also the server's default */ }
    })();
    return () => { cancelled = true; };
  }, [apiHost, apiPort]);

  // Open goes to the setting the check is about (its data-check), which can be far down the section. The sections load
  // on their own, so it is brought back until they are all there. After the shell's own effect, which scrolls to the top.
  useEffect(() => {
    if (!check) return undefined;
    const panel = document.getElementById('admin-panel');
    return revealWhileLoading(panel, () => panel.querySelector(`[data-check="${check}"]`), { ms: 4000, block: 'start', jump: true, focus: true });
  }, [check]);

  const select = (id) => { setCheck(null); setActive(id); setDirty(false); setProfileDirty(false); setDefaultsDirty(false); };
  const sectionLabel = (id) => SECTIONS.find((s) => s.id === id)?.label ?? id;
  const openRef = useRef(null);   // the shell's tab-click path, for Overview's Open links

  // A notification asked for a section ({id, n}; n changes per ask). It goes the way a tab click goes, so unsaved
  // changes still get their prompt; then the asker forgets the request, so a later visit opens on Overview.
  const sectionOpenedRef = useRef(onSectionOpened);
  useEffect(() => { sectionOpenedRef.current = onSectionOpened; });
  useEffect(() => {
    if (!openSection?.id || !openRef.current) return;
    openRef.current(openSection.id);
    sectionOpenedRef.current?.();
  }, [openSection]);

  if (openProjectId) {
    return (
      <div className={`h-full w-full overflow-y-auto ${theme.bg} ${theme.text}`}>
        <div className="max-w-4xl mx-auto px-4 md:px-8 py-6">
          <ProjectPage theme={theme} apiHost={apiHost} apiPort={apiPort} projectId={openProjectId}
            currentUserId={currentUserId} showToast={showToast} onBack={() => setOpenProjectId(null)} />
        </div>
      </div>
    );
  }

  return (
    <ConsoleShell theme={theme} sections={SECTIONS} active={active} onSelect={select} onBack={onBack} dirty={dirty || profileDirty || defaultsDirty} openRef={openRef} leaveRef={leaveRef}>
      {active === 'overview' && (
        <OverviewSection theme={theme} apiHost={apiHost} apiPort={apiPort} sectionLabel={sectionLabel}
          onOpenSection={(id, about = null) => { openRef.current(id); setCheck(about); }} />
      )}
      {active === 'activity' && <ActivitySection apiHost={apiHost} apiPort={apiPort} zone={zone} />}
      {active === 'people' && (
        <PeopleSection theme={theme} apiHost={apiHost} apiPort={apiPort} currentUserId={currentUserId} showToast={showToast}
          zone={zone} />
      )}
      {active === 'projects' && (
        <AdminProjectsSection theme={theme} apiHost={apiHost} apiPort={apiPort} currentUserId={currentUserId}
          showToast={showToast} onOpenProject={setOpenProjectId} />
      )}
      {active === 'phone' && (
        <PhoneLinesSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast}
          onDirtyChange={setDirty} zone={zone} />
      )}
      {active === 'calls' && (
        <CallsSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast} zone={zone} />
      )}
      {active === 'models' && (
        <ModelsSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast}
          onDirtyChange={setDirty} />
      )}
      {active === 'documents' && (
        <DocumentsSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast}
          onDirtyChange={setDirty} />
      )}
      {active === 'chat' && (
        <>
          <AssistantProfileSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast}
            refreshKey={previewVersion} onDirtyChange={setProfileDirty} />
          <ChatOptionsSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast}
            onSaved={() => setPreviewVersion((v) => v + 1)} />
        </>
      )}
      {active === 'defaults' && (
        <DefaultsSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast}
          onDirtyChange={setDefaultsDirty} />
      )}
      {active === 'usage' && <UsageSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast} />}
      {active === 'deployment' && (
        <DeploymentSection theme={theme} apiHost={apiHost} apiPort={apiPort} showToast={showToast}
          onDirtyChange={setDirty} onSaved={setZone} />
      )}
    </ConsoleShell>
  );
}
