import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import ProjectsTab from './ProjectsTab';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '' };

describe('ProjectsTab', () => {
  it('shows a card per project with my role and counts, and opens one', () => {
    const onOpenProject = vi.fn();
    render(<ProjectsTab theme={theme} onOpenProject={onOpenProject} projects={[
      { id: 'p1', name: 'Q3 Audit', description: 'Evidence', my_role: 'contributor', member_count: 4, doc_count: 12 },
    ]} />);
    expect(screen.getByText('Contributor')).toBeTruthy();
    expect(screen.getByText('4 members · 12 documents')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open project Q3 Audit' }));
    expect(onOpenProject).toHaveBeenCalledWith('p1');
  });

  it('says how to start when there are none', () => {
    render(<ProjectsTab theme={theme} onOpenProject={vi.fn()} projects={[]} />);
    expect(screen.getByText('No projects yet. Create one with New project.')).toBeTruthy();
  });
});

it('finds a project by description and clears a missing match', () => {
  render(<ProjectsTab theme={theme} projects={[
    { id: 'one', name: 'Reports', description: 'Summer survey', member_count: 1, doc_count: 1 },
    { id: 'two', name: 'Recipes', member_count: 1, doc_count: 2 },
  ]} />);
  const search = screen.getByLabelText('Search projects');
  fireEvent.change(search, { target: { value: 'SUMMER' } });
  expect(screen.getByText('Reports')).toBeVisible();
  expect(screen.queryByText('Recipes')).toBeNull();
  fireEvent.change(search, { target: { value: 'winter' } });
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(screen.getByText('Recipes')).toBeVisible();
});

it('keeps generated group text private until it is accepted and saved', async () => {
  const group = { id: 'g', name: 'Fieldwork', description: 'Original' };
  const api = { groups: async () => [group], groupDraft: async () => ({ description: 'Beacon notes' }), saveGroup: vi.fn() };
  render(<ProjectsTab theme={theme} api={api} reload={vi.fn()} projects={[]} />);
  await screen.findByRole('option', { name: 'Fieldwork' });
  fireEvent.change(screen.getByLabelText('Filter by group'), { target: { value: 'g' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Edit group Fieldwork' }));
  fireEvent.click(screen.getByText('Generate description'));
  fireEvent.click(await screen.findByText('Use draft'));
  expect(screen.getByLabelText('Description')).toHaveValue('Beacon notes');
  expect(api.saveGroup).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Save group'));
  expect(api.saveGroup).toHaveBeenCalledWith('g', { name: 'Fieldwork', description: 'Beacon notes' });
});

it('shows both filings and removes only the checked group', async () => {
  const groups = [{ id: 'a', name: 'Fieldwork' }, { id: 'b', name: 'Reports' }];
  const api = { groups: async () => groups, fileProject: vi.fn() };
  render(<ProjectsTab theme={theme} api={api} reload={vi.fn()} projects={[
    { id: 'p', name: 'Survey', my_role: 'reader', personal_groups: groups, member_count: 1, doc_count: 1 },
  ]} />);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const toggle = await screen.findByRole('button', { name: 'Groups for Survey' });
  expect(screen.getAllByText('Survey')).toHaveLength(1);
  fireEvent.click(toggle);
  const picker = within(screen.getByRole('dialog'));
  fireEvent.click(picker.getByRole('button', { name: 'Reports', pressed: true }));
  expect(api.fileProject).not.toHaveBeenCalled();
  fireEvent.click(picker.getByText('Confirm groups'));
  expect(api.fileProject).toHaveBeenCalledWith('p', 'b', 'remove');
});
