// Number collisions across the full list before filtering or choosing a file.
export function duplicateFileLabels(docs) {
  const names = new Map();
  const sameNames = new Map();
  for (const doc of docs || []) {
    const group = names.get(doc.name.trim().toLowerCase()) || [];
    group.push(doc);
    names.set(doc.name.trim().toLowerCase(), group);
  }
  for (const group of names.values()) {
    if (group.length > 1) group.forEach((doc, i) => sameNames.set(doc.id, `${i + 1} of ${group.length}`));
  }
  return sameNames;
}
