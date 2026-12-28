import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { SETS } from '../scripts/agent-value/strategies.mjs'
import { equilibrium } from '../scripts/agent-value/arene.mjs'
import { playJs, run } from '../scripts/agent-value/native/native.mjs'

const able = spawnSync('gcc', ['--version']).status === 0 && /avx512vl/.test((() => { try { return readFileSync('/proc/cpuinfo', 'utf8') } catch { return '' } })())
test('the C port gives the same battle as sim.js, with and without the arena variants', { skip: !able && 'needs gcc and AVX-512' }, async () => {
  const all = { counter: 2, capture: 6, big: 300, shield: 0.5, roll: 42, late: true }, split = [{ if: 'big', then: 'split', p: 200 }, { if: 'small', then: 'go', p: 80 }, { if: 'free_planet', then: 'go' }]
  const aim = [{ if: 'planet', then: 'go', p: 4 }, { if: 'planet', then: 'go', p: 9 }, { if: 'enemy_planet', then: 'go' }]
  const jobs = [
    { seed: 6, seconds: 25, sides: [{ gambits: aim }, { gambits: aim }] },
    { seed: 3, seconds: 25, sides: [{ gambits: SETS.pincer }, { gambits: SETS.cautious }] },
    { seed: 4, seconds: 25, sides: [{ gambits: split }, { gambits: SETS.wary }] },
    { seed: 5, seconds: 25, arena: all, sides: [{ gambits: split, breed: 'runner' }, { gambits: SETS.pincer, breed: 'tank' }] },
  ]
  assert.deepEqual(await run(jobs, 4), jobs.map(playJs))
})
test('equilibrium spreads over a cycle and settles on a dominant list', () => {
  for (const p of equilibrium([[0.5, 1, 0], [0, 0.5, 1], [1, 0, 0.5]])) assert.ok(Math.abs(p - 1 / 3) < 0.05)
  assert.ok(equilibrium([[0.5, 0.7, 0.6], [0.3, 0.5, 0.9], [0.4, 0.1, 0.5]])[0] > 0.99)
})
