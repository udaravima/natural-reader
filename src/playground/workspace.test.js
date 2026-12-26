// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { helperChoices, loadHelpers } from './workspace'

const file = (name, id = name) => ({ name, id, doc_id: 'content-' + id, version: 1 })
const entry = file('course/main.py')
const sibling = file('course/helper.py')
const selected = helperChoices(entry, [entry, sibling])

describe('Python workspace', () => {
  it('offers only unambiguous module paths inside the entry folder', () => {
    const docs = [entry, sibling, file('course/pkg/__init__.py'), file('course/pkg/part.py'),
      file('course/helper.py.txt'), file('course/../outside.py'), file('course//absolute.py'),
      file('course/pkg\\bad.py'), file('course/pkg/./item.py'), file('course/.hidden.py'),
      file('course/ambiguous.py', 'a'), file('course/ambiguous.py', 'b'), file('other/helper.py'),
      file('course/main.py', 'duplicate'), {...file('course/not_source.py'), state: 'attachment'}]
    expect(helperChoices(entry, docs).map(f => f.path)).toEqual(['helper.py', 'pkg/__init__.py', 'pkg/part.py'])
  })

  it('keeps single-file runs local and sends only selected bytes and paths to the worker', async () => {
    const api = { documents: vi.fn().mockResolvedValue([entry, sibling, file('course/other.py')]),
      readFile: vi.fn().mockResolvedValue(new Blob(['x'])) }
    const {signal} = new AbortController()
    expect(await loadHelpers(api, 'p', entry, [], signal)).toEqual([])
    expect(api.documents).not.toHaveBeenCalled()
    expect(await loadHelpers(api, 'p', entry, selected, signal)).toEqual([{path: 'helper.py', bytes: Uint8Array.of(120)}])
    expect(api.documents).toHaveBeenCalledWith('p', signal)
    expect(api.readFile).toHaveBeenCalledExactlyOnceWith(sibling.doc_id, signal, 512 * 1024)
  })

  it.each([
    [entry], [sibling], [entry, {...sibling, doc_id: 'replacement'}],
    [entry, {...sibling, name: 'course/moved.py'}], [entry, {...sibling, version: 2}],
  ])('rejects a missing, moved or replaced selection before reading bytes', async (...docs) => {
    const api = { documents: async () => docs, readFile: vi.fn() }
    await expect(loadHelpers(api, 'p', entry, selected, new AbortController().signal)).rejects.toThrow(/changed/)
    expect(api.readFile).not.toHaveBeenCalled()
  })

  it('stops on revoked membership or denied file access', async () => {
    const denied = vi.fn().mockRejectedValue(new Error('private refusal detail'))
    const api = {documents: denied, readFile: vi.fn()}
    await expect(loadHelpers(api, 'p', entry, selected, new AbortController().signal)).rejects.toThrow(/unavailable/)
    expect(api.readFile).not.toHaveBeenCalled()
    await expect(loadHelpers({documents: async () => [entry, sibling], readFile: denied},
      'p', entry, selected, new AbortController().signal)).rejects.toThrow(/unavailable/)
  })

  it('enforces file count and cumulative byte limits and honors cancellation', async () => {
    const docs = [entry, ...Array.from({length: 9}, (_, i) => file('course/mod' + i + '.py'))]
    const files = helperChoices(entry, docs)
    const api = {documents: async () => docs, readFile: vi.fn().mockResolvedValue(new Blob([new Uint8Array(300000)]))}
    const controller = new AbortController()
    await expect(loadHelpers(api, 'p', entry, files, controller.signal)).rejects.toThrow(/eight/)
    await expect(loadHelpers(api, 'p', entry, files.slice(0, 3), controller.signal)).rejects.toThrow(/512/)
    expect(api.readFile).toHaveBeenCalledTimes(2)
    controller.abort()
    await expect(loadHelpers(api, 'p', entry, files.slice(0, 1), controller.signal)).rejects.toThrow()
    expect(api.readFile).toHaveBeenCalledTimes(2)
  })
})

describe('lab data', () => {
  const script = file('lab/starter/test.py')
  const raw = {...file('lab/fixtures/pixels.raw'), state: 'attachment'}
  it('offers local data and shared fixtures without crossing into another exercise or solution', () => {
    const docs = [script, raw, file('lab/starter/data/a-b.csv'), file('lab/starter/config.json'),
      file('lab/fixtures/header.bin'), file('lab/fixtures/other.py'), file('lab/solution/result.json'),
      file('lab/solution/result.py'), file('lab/fixtures/../solution/result.json'),
      file('lab/starter/.private.json'), file('lab/starter/data\\other.csv'), file('lab/starter/x.png'),
      file('other/fixtures/data.csv'), file('lab/fixtures/duplicate.raw','a'), file('lab/fixtures/duplicate.raw','b')]
    expect(helperChoices(script, docs).map(f => [f.path, f.fixture])).toEqual([
      ['fixtures/pixels.raw', true], ['data/a-b.csv', false], ['config.json', false], ['fixtures/header.bin', true],
    ])
  })
  it('keeps raw bytes and checks the selected mount again before reading', async () => {
    const api = {documents: async () => [script, raw], readFile: vi.fn(async () => new Blob([Uint8Array.of(0, 255)]))}
    const [choice] = helperChoices(script, [raw])
    const {signal} = new AbortController()
    await expect(loadHelpers(api, 'p', script, [{...choice, fixture: false}], signal)).rejects.toThrow(/changed/)
    expect(api.readFile).not.toHaveBeenCalled()
    expect(await loadHelpers(api, 'p', script, [choice], signal)).toEqual([
      {path: 'fixtures/pixels.raw', fixture: true, bytes: Uint8Array.of(0, 255)},
    ])
  })
})
