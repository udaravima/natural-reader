import { describe, expect, it } from 'vitest'
import { hex, readTrace } from './trace'

const line = [2, 'line', '<module>', [['count', '2']]]
const raw = steps => JSON.stringify({steps, truncated: false})

describe('execution replay', () => {
  it('counts visits only on line events and preserves the source line', () => {
    const {events} = readTrace(raw([line, line, [2, 'exception', 'f', []], [2, 'return', 'f', []]]), 'a\r\nb')
    expect(events.map(event => event.visit)).toEqual([1,2,2,2])
    expect(events[0]).toMatchObject({source:'b', line:2, variables:[['count','2']]})
  })
  it('rejects invalid events, unbounded values and invalid positions', () => {
    const invalid = [null, 'bad', ' '.repeat(131073), raw(Array(201).fill(line)),
      raw([[0, 'line', '', []]]), raw([[3, 'line', '', []]]), raw([[1, 'call', '', []]]),
      raw([[1, 'line', '', [['name', {}]]]]), raw([[1, 'line', '', [['name', 'a'.repeat(129)]]]]),
      raw([[1, 'line', '', Array(13).fill(['name', 'value'])]])]
    for (const input of invalid) expect(readTrace(input, 'a\nb')).toBeNull()
  })
  it('pads hex offsets and byte values', () => {
    expect([hex(0), hex(255), hex(16,6)]).toEqual(['00','FF','000010'])
  })
})
