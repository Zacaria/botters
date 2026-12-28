import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMatch, step, advanceTo, applyInput, count, owned, hash, snapshot, restore, view, DOCTRINES, TPS } from '../sim.js'
import { playMatch } from '../scripts/agent-value/arena.mjs'
import { run as runNative } from '../scripts/agent-value/native/native.mjs'

const make = (roll = 12, units = 60) => {
  const s = createMatch(42, { arena: { sides: 3, units, counter: 1.5, late: true, breed: [0, 1, 2], roll, seconds: 60 } })
  ;[DOCTRINES.blob, DOCTRINES.wary, DOCTRINES.flanker].forEach((gambits, i) => assert.equal(applyInput(s, i, { gambits }).ok, true))
  return s
}

test('multi-camp replay, snapshot and roll are deterministic', () => {
  const a = make(), b = make(), other = make(13)
  for (const tick of [100, 400, 800]) {
    advanceTo(a, tick); advanceTo(b, tick)
    assert.equal(hash(a), hash(b))
  }
  advanceTo(other, 800)
  assert.notEqual(hash(a), hash(other))
  const c = restore(snapshot(a))
  advanceTo(a, 1200); advanceTo(b, 1200); advanceTo(c, 1200)
  assert.equal(hash(a), hash(b)); assert.equal(hash(a), hash(c))
  assert.deepEqual(a.ended, b.ended); assert.deepEqual(a.ended, c.ended)
})

test('rotational map and equal armies', () => {
  const s = make(), c = -0.5, t = Math.sqrt(3) / 2
  assert.deepEqual(count(s), [60, 60, 60]); assert.deepEqual(owned(s), [1, 1, 1])
  for (const p of s.planets) {
    const x = p.x - 600, y = p.y - 350
    assert.ok(s.planets.some(q => Math.hypot(q.x - (600 + x * c - y * t), q.y - (350 + x * t + y * c)) < 1e-6 && q.r === p.r))
  }
  for (const p of s.planets.slice(0, 3)) assert.ok(Math.abs(Math.hypot(p.x - 600, p.y - 350) - 300) < 1e-6)
})

test('contested planets do not capture; both other camps are foes', () => {
  const s = make(), p = s.planets[3]
  for (let i = 0; i < s.N; i++) if (s.alive[i]) { s.x[i] = s.side[i] === 0 ? 50 : p.x; s.y[i] = s.side[i] === 0 ? 50 : p.y }
  advanceTo(s, 10)
  assert.equal(p.owner, -1); assert.equal(p.prog, 0)
  const home = s.planets[0]; home.x = p.x; home.y = p.y
  applyInput(s, 0, { gambits: [{ if: 'planet_attacked', then: 'go', p: 2000 }] })
  advanceTo(s, 20)
  assert.ok(s.bats.filter(b => b.side === 0 && b.n).some(b => b.tx === home.x && b.ty === home.y))
})

test('elimination, time ranking, and ties', () => {
  const s = make()
  for (let i = 0; i < s.N; i++) if (s.side[i] === 2) s.alive[i] = 0
  s.planets[2].owner = -1
  advanceTo(s, 10)
  assert.equal(s.out[2], 10); assert.equal(s.ended, null)
  s.endTick = 20
  advanceTo(s, 20)
  assert.equal(s.ended.reason, 'time'); assert.equal(s.ended.ranks[2], 3)
  assert.equal(s.ended.winner, null); assert.deepEqual(s.ended.ranks, [1, 1, 3])
  const r = restore(snapshot(s)); assert.deepEqual(r.out, s.out)
  for (const byPlanets of [true, false]) {
    const t = make(); t.endTick = 10
    if (byPlanets) t.planets[3].owner = 1
    else t.alive[t.per] = 0
    advanceTo(t, 10)
    assert.equal(t.ended.winner, byPlanets ? 1 : null)
    assert.deepEqual(t.ended.ranks, byPlanets ? [2, 1, 2] : [1, 3, 1])
  }
})

test('view totals, enemy sides, and fog', () => {
  const s = make(), v = view(s, 0)
  assert.equal(v.you, 0); assert.equal(v.totals.enemy, 120); assert.equal(v.totals.planets.enemy, 2)
  assert.deepEqual(v.totals.camps.map(c => c.units), [60, 60, 60]); assert.equal(v.enemies.length, 0)
  s.bats[3].cx = s.bats[0].cx; s.bats[3].cy = s.bats[0].cy
  assert.equal(view(s, 0).enemies[0].side, 1)
  assert.equal(v.planets[2].side, 2)
  assert.equal(applyInput(s, 0, { surrender: true }).error, 'no surrender with more than two camps')
})

test('small armies, four camps and invalid options', () => {
  for (const arena of [{ sides: 1 }, { sides: 7 }, { sides: 2.5 }, { units: 2 }, { units: 1201 }, { units: 3.5 }]) assert.throws(() => createMatch(1, { arena }))
  const s = createMatch(1, { arena: { sides: 4, units: 12, seconds: 20 } })
  advanceTo(s, 20 * TPS); assert.equal(s.tick, 20 * TPS)
  assert.ok(count(s).every(n => n <= s.per))
  const a = make(); advanceTo(a, 60 * TPS); assert.ok(count(a).every(n => n <= a.per))
})

test('offline runner accepts camps and options', () => {
  const result = playMatch({ seed: 1, seconds: 1, arena: { units: 12 }, sides: [0, 1, 2].map(() => ({ gambits: DOCTRINES.blob })) })
  assert.equal(result.units.length, 3); assert.equal(result.ranks.length, 3); assert.equal(typeof result.hash, 'number')
})

test('native runner rejects unsupported variants', async () => {
  const side = { gambits: DOCTRINES.blob }
  for (const job of [{ sides: [side, side, side] }, { sides: [side, side], arena: { sides: 3 } }, { sides: [side, side], arena: { units: 1200 } }])
    await assert.rejects(runNative([job]), /exactly two camps with default units/)
})
