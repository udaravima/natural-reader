import PythonPlayground from './PythonPlayground'

const scratch = { name: 'playground.py' }

export default function ScratchPlayground({ workspace }) {
  return <>
    {!workspace && <a className="underline text-sm" href="?playground" target="_blank" rel="noopener noreferrer">Open a new coding workspace in another tab</a>}
    <p className="text-sm">Try Python without uploading a file. Leaving the playground discards your edits.</p>
    <PythonPlayground embedded workspace={workspace} entry={scratch} source={'print("Hello, Python!")\n'} />
  </>
}
