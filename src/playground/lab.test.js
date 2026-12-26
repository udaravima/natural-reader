// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { labHint, labTests, pairedSolution, readSolution } from './lab'

const entry = {id:'a', doc_id:'starter', version:1, name:'lab/starter/tool.py'}
const solution = {id:'b', doc_id:'answer', version:1, name:'lab/solution/tool.py'}

describe('lab feedback', () => {
  it('runs only selected same-folder test scripts for importable modules', () => {
    const files = ['test_tool.py', 'other_test.py', 'pkg/test_tool.py', 'data.json', 'tool.py'].map(path => ({path}))
    expect(labTests(entry, files)).toEqual(files.slice(0, 2))
    expect(labTests({...entry, name:'not-importable.py'}, files)).toEqual([])
    expect(labTests(entry, [])).toEqual([])
  })
  it('pairs only a unique matching solution in the same lab', () => {
    expect(pairedSolution(entry, [solution])).toEqual(solution)
    expect(pairedSolution(entry, [solution, {...solution, id:'c'}])).toBeNull()
    expect(pairedSolution(entry, [{...solution, name:'other/solution/tool.py'}])).toBeNull()
    expect(pairedSolution(entry, [{...solution, state:'attachment'}])).toBeNull()
  })
  it('refuses changed or removed files before fetching solution bytes', async () => {
    for (const docs of [[solution], [entry], [entry, {...solution, version:2}], [{...entry, doc_id:'updated'}, solution]]) {
      const api = {documents: async () => docs, readFile: vi.fn()}
      await expect(readSolution(api, 'p', entry, solution, new AbortController().signal)).rejects.toThrow()
      expect(api.readFile).not.toHaveBeenCalled()
    }
  })
  it('bounds comparison size and forwards cancellation', async () => {
    const signal = new AbortController().signal
    const api = {documents: async () => [entry, solution], readFile: vi.fn(async () => new Blob(['x'.repeat(100001)]))}
    await expect(readSolution(api, 'p', entry, solution, signal)).rejects.toThrow(RangeError)
    expect(api.readFile).toHaveBeenCalledWith('answer', signal, 100000)
  })
  it('uses a local hint without including arbitrary error content', () => {
    expect(labHint('FileNotFoundError on line 3')).toContain('path')
    expect(labHint('__proto__')).toBe(labHint())
    expect(labHint('unrecognized error')).toBe(labHint())
  })
})
