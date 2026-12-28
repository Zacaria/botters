import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createArena, CHAMPION } from '../scripts/agent-value/local-arena.mjs'
import { run } from '../scripts/agent-value/native/native.mjs'
import { createMatch } from '../sim.js'

const player = { breed: 'runner', gambits: [{ if: 'planet', then: 'go', p: 4 }, { if: 'free_planet', then: 'go' }] }
const roll = i => createHmac('sha256', 'test-secret').update(String(i)).digest().readUInt32BE(0) || 1

test('three rounds play nine real hidden-roll fights and accept changed choices', async () => {
  const arena = createArena({ mapSeed: 42, rollSeed: 'test-secret' })
  const choices = [player, { ...player, breed: 'tank' }, { breed: 'grunt', gambits: [{ if: 'planet', then: 'go', p: 9 }, { if: 'always', then: 'hold' }] }]
  const results = []
  for (const choice of choices) results.push(await arena.playRound(choice))
  assert.deepEqual(results.map(r => r.round), [1, 2, 3])
  for (const r of results) {
    assert.equal(r.wins + r.draws + r.losses, 9)
    assert.equal(r.majority, r.wins >= 5 ? 'win' : r.losses >= 5 ? 'loss' : 'draw')
    assert.doesNotMatch(JSON.stringify(r), /seed|roll|hash/i)
  }
  const roundWins = results.filter(r => r.majority === 'win').length, roundLosses = results.filter(r => r.majority === 'loss').length
  assert.equal(results[2].match, roundWins >= 2 ? 'win' : roundLosses >= 2 ? 'loss' : 'draw')
  await assert.rejects(arena.playRound(player), /three rounds/i)
  const jobs = Array.from({ length: 27 }, (_, i) => ({ seed: 42, seconds: 180, arena: { counter: 1.5, late: true, roll: roll(i) }, sides: [choices[Math.floor(i / 9)], CHAMPION] }))
  assert.equal(new Set(jobs.map(j => j.arena.roll)).size, 27)
  const fights = await run(jobs)
  for (let i = 0; i < 3; i++) {
    const group = fights.slice(i * 9, i * 9 + 9)
    assert.deepEqual([results[i].wins, results[i].draws, results[i].losses], [group.filter(f => f.winner === 0).length, group.filter(f => f.winner === null).length, group.filter(f => f.winner === 1).length])
  }
  const changed = await run([{ ...jobs[0], sides: [choices[1], CHAMPION] }, { ...jobs[0], sides: [{ ...player, gambits: [{ if: 'planet', then: 'go', p: 9 }, { if: 'free_planet', then: 'go' }] }, CHAMPION] }])
  assert.notEqual(changed[0].hash, fights[0].hash)
  assert.notEqual(changed[1].hash, fights[0].hash)
  const a = createMatch(42, { arena: { roll: roll(0) } }), b = createMatch(42, { arena: { roll: roll(1) } })
  assert.deepEqual(a.planets.map(p => [p.x, p.y, p.r]), b.planets.map(p => [p.x, p.y, p.r]))
  assert.notEqual(a.x[0], b.x[0])
})

test('invalid choices do not consume a round', async () => {
  const arena = createArena({ mapSeed: 42, rollSeed: 'test-secret' })
  await assert.rejects(arena.playRound({ ...player, breed: 'invalid' }), /breed/i)
  await assert.rejects(arena.playRound({ breed: 'tank', gambits: [{ if: 'oops', then: 'go' }] }), /condition/i)
})
