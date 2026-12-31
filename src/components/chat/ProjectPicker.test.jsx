import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import ProjectPicker from './ProjectPicker';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '', hover: '' };
const maps = { id: 'a', name: 'Maps', position: 0 }, travel = { id: 'b', name: 'Travel', position: 1 };
const PROJECTS = [
    { id: '1', name: 'North', personal_groups: [maps, travel] },
    { id: '2', name: 'South', personal_groups: [travel] },
    { id: '3', name: 'East' },
];
const FILES = [{ id: 'guide', name: 'labs/Guide.md' }, { id: 'old', name: 'archive/Guide.md' }, { id: 'pic', name: 'a.png', state: 'attachment' }];

async function mount(over = {}) {
    const props = { theme, scope: { kind: 'none' }, multiple: true, loadProjects: vi.fn(async () => PROJECTS),
        loadProjectFiles: vi.fn(async () => FILES), onPick: vi.fn(), onClose: vi.fn(), ...over };
    const view = render(<ProjectPicker {...props} />);
    await screen.findByRole('list', { name: 'Projects' });
    return { props, ...view };
}
const box = (name) => screen.getByRole('checkbox', { name });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const names = () => within(screen.getByRole('list', { name: 'Projects' })).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'));

describe('ProjectPicker', () => {
    it('turns groups into projects that can be adjusted, and names them', async () => {
        const { props } = await mount();
        press('Maps (1)');
        press('Travel (1 of 2)');           // says how much of a group is already in
        expect(screen.getByRole('button', { name: 'Travel (2)' })).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(box('North'));
        fireEvent.click(box('East'));
        press('Use 2 projects');
        expect(props.onPick).toHaveBeenCalledWith({ kind: 'projects', projectIds: ['2', '3'], projectNames: ['South', 'East'] });
    });

    it('gives one whole project as a project, which the server keeps with the chat', async () => {
        const { props } = await mount();
        fireEvent.click(box('East'));
        press('Use 1 project');
        expect(props.onPick).toHaveBeenCalledWith({ kind: 'project', project: { id: '3', name: 'East' } });
    });

    it('finds projects by their name or their group, and keeps ticks the search hides', async () => {
        await mount();
        fireEvent.click(box('East'));
        const search = screen.getByRole('searchbox', { name: 'Find a project or group' });
        fireEvent.change(search, { target: { value: 'travel' } });
        expect(names()).toEqual(['North', 'South']);
        expect(screen.getByRole('button', { name: 'Use 1 project' })).toBeEnabled();
        fireEvent.change(search, { target: { value: 'zzz' } });
        expect(screen.getByText('Nothing matches.')).toBeInTheDocument();
        fireEvent.change(search, { target: { value: '' } });
        expect(box('East')).toBeChecked();
    });

    it('opens with what the chat uses ticked and at the top, without projects the person has left', async () => {
        await mount({ scope: { kind: 'projects', projectIds: ['3', 'gone'], projectFiles: { gone: ['x'], 3: ['guide'] } } });
        expect(names()[0]).toBe('East');
        expect(box('East')).toBeChecked();
        expect(screen.getByText('1 project selected')).toBeInTheDocument();
        expect(screen.getByText('1 file')).toBeInTheDocument();
    });

    it('starts from the single project of the chat, so another can be added', async () => {
        const { props } = await mount({ scope: { kind: 'project', project: { id: '1', name: 'North' } } });
        fireEvent.click(box('South'));
        press('Use 2 projects');
        expect(props.onPick).toHaveBeenCalledWith({ kind: 'projects', projectIds: ['1', '2'], projectNames: ['North', 'South'] });
    });

    it('narrows a project to a folder, and keeps that when a group adds another project', async () => {
        const { props } = await mount();
        press('Files in North');
        fireEvent.click(await screen.findByRole('checkbox', { name: 'labs/' }));
        expect(screen.queryByRole('checkbox', { name: 'a.png' })).toBeNull();   // attachments aren't searched
        press('Travel (1 of 2)');
        press('Use 2 projects');
        expect(props.onPick).toHaveBeenCalledWith({ kind: 'projects', projectIds: ['1', '2'],
            projectNames: ['North', 'South'], projectFiles: { 1: ['guide'] } });
    });

    it('takes every file as the whole project, and no file as leaving it out', async () => {
        const { props } = await mount();
        press('Files in North');
        fireEvent.click(await screen.findByRole('checkbox', { name: 'labs/' }));
        fireEvent.click(box('archive/'));
        press('Use 1 project');
        expect(props.onPick).toHaveBeenCalledWith({ kind: 'project', project: { id: '1', name: 'North' } });
        fireEvent.click(box('labs/'));
        fireEvent.click(box('archive/'));
        expect(box('North')).not.toBeChecked();
        expect(screen.getByRole('button', { name: 'Use projects' })).toBeDisabled();
    });

    it('a file deleted since doesn\'t keep its project in', async () => {
        await mount({ scope: { kind: 'projects', projectIds: ['1'], projectNames: ['North'], projectFiles: { 1: ['gone', 'guide'] } } });
        press('Files in North');
        fireEvent.click(await screen.findByRole('checkbox', { name: 'labs/' }));      // the last one there is
        expect(box('North')).not.toBeChecked();
        expect(screen.getByRole('button', { name: 'Use projects' })).toBeDisabled();
    });

    // A browser puts the cursor in the first field of a window it opens, and a phone then covers the list with its keyboard.
    it.each([['a mouse', true], ['a finger', false]])('opened with %s, puts the cursor in the search box: %s', async (_, fine) => {
        const before = window.matchMedia;
        window.matchMedia = () => ({ matches: fine });
        try { await mount(); } finally { window.matchMedia = before; }
        expect(document.activeElement).toBe(fine ? screen.getByRole('searchbox') : screen.getByRole('dialog'));
    });

    it('Clear unticks everything; Escape closes without choosing', async () => {
        const { props } = await mount();
        press('Travel (2)');
        press('Clear');
        expect(screen.getByText('Nothing selected')).toBeInTheDocument();
        fireEvent(screen.getByRole('dialog', { hidden: true }), new Event('cancel', { cancelable: true }));
        expect(props.onClose).toHaveBeenCalledTimes(1);
        expect(props.onPick).not.toHaveBeenCalled();
    });

    it('says it is loading, that it failed and can retry, and that there is nothing to choose', async () => {
        const loadProjects = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
        render(<ProjectPicker theme={theme} scope={{ kind: 'none' }} multiple loadProjects={loadProjects} onPick={vi.fn()} onClose={vi.fn()} />);
        expect(screen.getByText('Loading projects…')).toBeInTheDocument();
        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load projects.");
        press('Retry');
        expect(await screen.findByText("You're not in any project yet.")).toBeInTheDocument();
    });

    it('a new loader from the page around it does not reload and drop the ticks', async () => {
        const { props, rerender } = await mount();
        fireEvent.click(box('East'));
        const other = vi.fn(async () => PROJECTS);
        rerender(<ProjectPicker {...props} loadProjects={other} />);
        expect(other).not.toHaveBeenCalled();
        expect(box('East')).toBeChecked();
    });
});
