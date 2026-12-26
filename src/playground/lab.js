import { entryName, matchesFile } from './workspace'

export function labTests(entry, selected) {
  const name = entry.name.split('/').at(-1)
  if (name !== entryName(entry) || name === '__init__.py') return []
  return selected.filter(file => !file.fixture && /^(?:test\w*|\w+_test)\.py$/.test(file.path))
}

export function pairedSolution(entry, documents) {
  const parts = entry.name.split('/')
  if (parts.at(-2) !== 'starter') return null
  parts[parts.length - 2] = 'solution'
  const path = parts.join('/')
  const matches = documents.filter(doc => doc.name === path)
  return matches.length === 1 && matches[0].state !== 'attachment' ? matches[0] : null
}

export async function readSolution(api, projectId, entry, solution, signal) {
  const docs = await api.documents(projectId, signal)
  const current = pairedSolution(entry, docs)
  if (!current || !matchesFile(solution, current) ||
      !docs.some(doc => doc.name === entry.name && matchesFile(entry, doc))) {
    throw new Error('Reopen the project to review the current files.')
  }
  const blob = await api.readFile(current.doc_id, signal, 100000)
  if (blob.size > 100000) throw new RangeError()
  return blob.text()
}

const hints = {
  AssertionError: 'Find the first failing assertion. Write down its expected value and print the actual value for that input.',
  FileNotFoundError: 'Check the path in the error against Include project files. Select the matching data file and check uppercase letters.',
  ModuleNotFoundError: 'Check the import name and select its Python file. Include any modules it imports too.',
  IndexError: 'Print the index and the length of the sequence. The last valid positive index is one less than the length.',
  KeyError: 'Print the available keys and compare their spelling and types with the requested key.',
  TypeError: 'Use type() on each input to the failing operation. Check whether a number was read as text.',
  NotImplementedError: 'Find the unfinished function. Read its first test and implement the smallest case before adding edge cases.',
  ZeroDivisionError: 'Check when the denominator becomes zero. What should the function return for that input?',
  SyntaxError: 'Check the reported line and the line above it for missing brackets, quotes or a colon.',
}

export function labHint(summary) {
  const type = summary?.split(' ')[0]
  return Object.hasOwn(hints, type) ? hints[type] : 'Try one small input by hand. Predict the output, then print intermediate values to find where they diverge.'
}
