import PythonPlayground from './PythonPlayground'

const scratch = { name: 'playground.py' }

export default function ScratchPlayground() {
  return <>
    <p className="text-sm">Try Python without uploading a file. Leaving the playground discards your edits.</p>
    <PythonPlayground embedded entry={scratch} source={'print("Hello, Python!")\n'} />
  </>
}
