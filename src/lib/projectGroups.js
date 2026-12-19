// A server before migration 042 returns just the first filing.
export function groupsFor(project) {
    return project.personal_groups ?? (project.personal_group ? [project.personal_group] : []);
}

export function projectGroups(projects) {
    const groups = new Map(projects.flatMap(groupsFor).map(group => [group.id, group]));
    return [...groups.values()].sort((a, b) => a.position - b.position);
}
