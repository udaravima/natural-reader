import { Folder } from 'lucide-react';

function Branch({ items, select, current }) {
  return <ul className="ms-3 border-s border-current/20 ps-2">
    {[...items].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([name, node]) => (
      <li key={name}>
        <button className="flex items-center gap-2 min-h-10 text-left aria-current:font-bold"
          aria-current={current === node.path ? 'location' : undefined} onClick={() => select(node.path)}>
          <Folder size={15} aria-hidden="true" /><span className="wrap-anywhere">{name}</span>
        </button>
        {!!node.children.size && <Branch items={node.children} select={select} current={current} />}
      </li>
    ))}
  </ul>;
}

export default function FolderTree({ docs, current, select }) {
  const root = new Map();
  for (const doc of docs) {
    let level = root;
    let path = '';
    for (const part of doc.name.split('/').slice(0, -1)) {
      path += part + '/';
      if (!level.has(part)) level.set(part, { path, children: new Map() });
      level = level.get(part).children;
    }
  }
  return <details>
    <summary className="cursor-pointer py-2">Folder tree</summary>
    <div className="max-h-64 overflow-auto"><Branch items={root} current={current} select={select} /></div>
  </details>;
}
