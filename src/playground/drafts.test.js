import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentDraft, projectDrafts } from './drafts'

const file = {id: 'script', name: 'starter/check.py', version: 2, doc_id: 'source'}
const open = (owner = 'student', project = 'lab') => {
  const store = projectDrafts(owner, project)
  const unsubscribe = store.subscribe(() => {})
  cleanups.push(unsubscribe)
  return store
}
const cleanups = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('project drafts', () => {
  it('requires an account and project and writes nothing on open', () => {
    expect(projectDrafts(null, 'lab')).toBeNull()
    expect(projectDrafts('student', '')).toBeNull()
    open()
    expect(localStorage.length).toBe(0)
  })
  it('isolates projects and learners and clears only their records', () => {
    const first = open()
    const second = open('another')
    const third = open('student', 'another-lab')
    first.write(file, null, 'a')
    first.write({...file, id:'copy'}, null, 'b')
    expect(second.snapshot().size).toBe(0)
    expect(third.snapshot().size).toBe(0)
    second.write(file, null, 'c')
    third.write(file, null, 'd')
    first.clear()
    expect(open().snapshot().size).toBe(0)
    expect(open('another').snapshot().get(second.key(file.id)).code).toBe('c')
    expect(open('student', 'another-lab').snapshot().get(third.key(file.id)).code).toBe('d')
  })
  it('restores empty edits and completion only for matching versions, bytes and paths', () => {
    const store = open()
    store.write(file, null, '', true)
    const item = open().snapshot().get(store.key(file.id))
    expect(item).toMatchObject({code:'', done:true})
    expect(currentDraft(item, file)).toBe(true)
    for (const change of [{name:'other.py'}, {version:3}, {doc_id:'new'}]) {
      expect(currentDraft(item, {...file, ...change})).toBe(false)
    }
  })
  it('refuses an out-of-date write, clear or resurrection after another tab saves or clears', () => {
    const first = open()
    const old = first.write(file, null, 'a')
    const other = open()
    const latest = other.write(file, old, 'b')
    expect(() => first.write(file, old, 'c')).toThrow(/changed/)
    expect(() => first.write(file, old, null)).toThrow(/changed/)
    expect(first.snapshot().get(first.key(file.id))).toEqual(latest)
    other.clear()
    expect(() => first.write(file, latest, 'd')).toThrow(/changed/)
    expect(localStorage.length).toBe(0)
  })
  it('keeps the previous recovery point on oversized edits and storage failure', () => {
    const store = open()
    const old = store.write(file, null, 'a')
    expect(() => store.write(file, old, 'x'.repeat(100001))).toThrow(/100,000/)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(() => store.write(file, old, 'b')).toThrow(/Download/)
    expect(open().snapshot().get(store.key(file.id))).toEqual(old)
  })
  it('allows damaged records to be deleted and handles denied reads', () => {
    const store = open()
    localStorage.setItem(store.key(file.id), '{broken')
    const reopened = open()
    const bad = reopened.snapshot().get(store.key(file.id))
    expect(bad.invalid).toBe(true)
    reopened.write(file, bad, null)
    expect(localStorage.length).toBe(0)
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked') })
    expect(open().snapshot()).toBeNull()
  })
})
