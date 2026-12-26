import ProjectPlayground from '../../playground/ProjectPlayground';
import DescriptionDraft from '../DescriptionDraft';
import SectionTabs from '../SectionTabs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Pencil, Loader2, MessageSquare } from 'lucide-react';
import { projectsApi } from '../../lib/projectsApi';
import { roleLabel } from '../../lib/projectRoles';
import { useLatest } from '../../hooks/useLatest';
import ProjectDocsTab from './ProjectDocsTab';
import MembersTab from './MembersTab';
import ActivityTab from './ActivityTab';
import PhoneTab from './PhoneTab';

const TABS = [['documents', 'Documents'], ['playground', 'Playground'], ['members', 'Members'], ['activity', 'Activity'], ['phone', 'Phone']];

/**
 * One project (A0 §10): header (name, description, my role, Edit / Leave /
 * Delete as `can` allows) and Documents | Members | Activity tabs (and Phone for those who may put the project on a line). Any
 * refusal reloads the project, so controls the server no longer allows
 * disappear; a project I can no longer see sends me back with the notice.
 * "Ask about this project" (any member) opens a chat about it through
 * `onAskProject({ id, name })`. It needs both: the prop (chat is available to
 * this user) and a role in the project. A site admin who is not a member has
 * no `my_role` (the page still shows them admin controls), and the server
 * refuses a project chat for a non-member, so they don't get the button.
 */
export default function ProjectPage({ theme, apiHost, apiPort, projectId, currentUserId, showToast, onBack, backLabel = 'Projects', onChanged, onOpenDoc, onAskProject, isAdmin = false }) {
  const api = useMemo(() => projectsApi(apiHost, apiPort), [apiHost, apiPort]);
  const [project, setProject] = useState(null);
  const [tab, setTab] = useState('documents');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ name: '', description: '' });
  const [confirm, setConfirm] = useState(null); // 'leave' | 'delete'
  const [busy, setBusy] = useState(false);
  const cb = useLatest({ showToast, onBack, onChanged });

  const reload = useCallback(async () => {
    try {
      const fresh = await api.get(projectId);
      setProject(fresh);
      if (!fresh.my_role) setTab(previous => previous === 'playground' ? 'documents' : previous);
      if (!fresh.can.phone) setTab(previous => previous === 'phone' ? 'documents' : previous);
      if (!fresh.can.edit) setEditing(false); // lost the right to edit: leave the form
    } catch (e) {
      cb.current.showToast(e.message, 5000);
      cb.current.onChanged?.();
      cb.current.onBack();
    }
  }, [api, projectId, cb]);

  useEffect(() => { reload(); }, [reload]);

  // A change inside a tab: refresh this project and tell the Library.
  const changed = () => { reload(); cb.current.onChanged?.(); };

  const act = async (fn) => {
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      showToast(e.message, 5000);
      await reload();
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  if (!project) return <p className={`text-xs ${theme.textMuted}`}>Loading…</p>;
  const { can } = project;

  const startEdit = () => { setDraft({ name: project.name, description: project.description || '' }); setEditing(true); };
  const save = (e) => {
    e.preventDefault();
    act(async () => {
      const saved = await api.update(project.id, { name: draft.name.trim(), description: draft.description.trim() || null });
      setProject(saved);
      setEditing(false);
      onChanged?.();
    });
  };
  const leave = () => act(async () => {
    await api.removeMember(project.id, currentUserId);
    showToast(`You left ${project.name}.`, 3000);
    onChanged?.();
    onBack();
  });
  const remove = () => act(async () => {
    await api.remove(project.id);
    showToast(`Deleted ${project.name}.`, 3000);
    onChanged?.();
    onBack();
  });

  return (
    <div className="flex flex-col gap-4">
      {/* The name keeps at least 15rem; where the buttons don't fit beside that, they go below it. */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1 min-w-0 flex-1 basis-60">
          <button onClick={onBack} className="self-start text-sm underline text-blue-600 flex items-center gap-1">
            <ArrowLeft size={16} /> {backLabel}
          </button>
          {editing ? (
            <form onSubmit={save} className="flex flex-col gap-2">
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={200}
                aria-label="Project name" disabled={busy}
                className={`px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} ${theme.text}`} />
              <textarea rows={3} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                aria-label="Project description" placeholder="Description (optional)" disabled={busy}
                className={`px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} ${theme.text}`} />
              {project.my_role && <DescriptionDraft request={() => api.projectDraft(project.id)} disabled={busy} setBusy={setBusy}
                onUse={description => setDraft({ ...draft, description })} />}
              <span className="flex gap-2">
                <button type="submit" disabled={busy || !draft.name.trim()}
                  className="px-2 py-1 text-xs rounded bg-blue-500 text-white disabled:opacity-50">
                  {busy ? <Loader2 size={12} className="animate-spin" /> : 'Save'}
                </button>
                <button type="button" disabled={busy} onClick={() => setEditing(false)} className="text-xs underline">Cancel</button>
              </span>
            </form>
          ) : (
            <>
              <h2 className="text-2xl font-semibold flex flex-wrap items-center gap-2">
                <span className="wrap-anywhere">{project.name}</span>
                {project.my_role && (
                  <span className="text-xs px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-700">{roleLabel(project.my_role)}</span>
                )}
              </h2>
              {project.description && <p className={`text-xs ${theme.textSecondary}`}>{project.description}</p>}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {onAskProject && project.my_role && (
            <button onClick={() => onAskProject({ id: project.id, name: project.name })} aria-label="Ask about this project"
              className="flex items-center gap-2 px-3 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-600">
              <MessageSquare size={12} /> Ask about this project
            </button>
          )}
          {can.edit && !editing && (
            <button onClick={startEdit} aria-label="Edit project" className="flex items-center gap-1 underline">
              <Pencil size={12} /> Edit
            </button>
          )}
          {can.leave && <button onClick={() => setConfirm('leave')} aria-label="Leave project" className="underline">Leave</button>}
          {can.delete && (
            <button onClick={() => setConfirm('delete')} aria-label="Delete project" className="underline text-red-500">Delete project</button>
          )}
        </div>
      </div>

      {confirm && (
        <div className={`flex flex-wrap items-center gap-2 p-2 text-sm rounded border ${theme.border}`}>
          <span className={theme.textSecondary}>
            {confirm === 'leave'
              ? `Leave ${project.name}? You lose access to its documents unless they're in your library.`
              : `Delete ${project.name}? Members lose access. Documents stay in the libraries of people who hold them; a document only this project held is deleted.`}
          </span>
          <button onClick={confirm === 'leave' ? leave : remove} disabled={busy} className="underline text-red-500">
            {confirm === 'leave' ? 'Confirm leave' : 'Confirm delete'}
          </button>
          <button onClick={() => setConfirm(null)} className="underline">Cancel</button>
        </div>
      )}

      <SectionTabs label="Project sections" theme={theme}
        tabs={TABS.filter(([key]) => (key !== 'phone' || can.phone) && (key !== 'playground' || project.my_role))} active={tab} onSelect={setTab}>
      {tab === 'documents' && (
        <ProjectDocsTab theme={theme} api={api} project={project} showToast={showToast} onOpenDoc={onOpenDoc}
          onRefused={reload} onChanged={changed} />
      )}
      {tab === 'playground' && project.my_role && (
        <ProjectPlayground key={JSON.stringify([currentUserId, project.id])} owner={currentUserId} api={api} projectId={project.id} theme={theme} />
      )}
      {tab === 'members' && (
        <MembersTab theme={theme} api={api} project={project} currentUserId={currentUserId} showToast={showToast}
          onRefused={reload} onChanged={changed} isAdmin={isAdmin} />
      )}
      {tab === 'activity' && <ActivityTab theme={theme} api={api} project={project} />}
      {tab === 'phone' && can.phone && (
        <PhoneTab theme={theme} apiHost={apiHost} apiPort={apiPort} project={project} showToast={showToast} />
      )}
      </SectionTabs>
    </div>
  );
}
