import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_TURNS, addTurn, citationTarget, notice } from '../src/features/chat/chat.js'
import { resolveJump } from '../src/features/graphs/utils/sourceJump.js'

const result = { analysisId: 'S', commitSha: 'abc' }
const citation = { fileId: 'f', path: 'a.ts', startLine: 3, endLine: 9 }
const tree = { analysisId: 'S', commitSha: 'abc', entries: [{ id: 'f', path: 'a.ts', type: 'blob' }] }

test('citation opens the exact file and range', () => {
  const target = citationTarget('R', result, citation)
  assert.equal(resolveJump(target, 'R', 'S', tree, 'abc').file.id, 'f')
  assert.deepEqual([target.start, target.end], [3, 9])
})

test('citation from another snapshot is rejected', () => {
  const target = citationTarget('R', { ...result, commitSha: 'old' }, citation)
  assert.ok(resolveJump(target, 'R', 'S', tree, 'abc').error)
})

test('turns are bounded and unknown status has a message', () => {
  let turns = []
  for (let i = 0; i < MAX_TURNS + 3; i++) turns = addTurn(turns, i)
  assert.equal(MAX_TURNS, 5)
  assert.equal(turns.length, MAX_TURNS)
  assert.equal(turns[0], 3)
  assert.ok(notice('something_new'))
})