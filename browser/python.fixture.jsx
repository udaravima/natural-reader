import {createRoot} from 'react-dom/client'
import Preview from '../src/components/projects/ProjectPreview'

export function mount() {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  const api = {readFile: async () => new Blob(["print(6 * 7, end='')"])}
  createRoot(host).render(<Preview api={api} doc={{name: 'lesson.py', doc_id: 'test'}} />)
}
