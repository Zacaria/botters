import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMatch, step, hash, snapshot, restore, MAXPER, TPS, ROLES } from '../sim.js'

test('arena duration, roll and fixed breeds preserve map and random draw count', () => {
  const base = createMatch(42), breed = createMatch(42, { arena: { breed: [0, 2], seconds: 40 } })
  assert.equal(breed.endTick, 40 * TPS)
  assert.equal(base.rng, breed.rng)
  assert.deepEqual(base.planets.map(({ x, y, r }) => [x, y, r]), breed.planets.map(({ x, y, r }) => [x, y, r]))
  for (let i = 0; i < breed.N; i++) if (breed.alive[i]) assert.equal(breed.role[i], i < MAXPER ? 0 : 2)
  const roll = createMatch(42, { arena: { roll: 9 } })
  assert.deepEqual(base.planets.map(({ x, y, r }) => [x, y, r]), roll.planets.map(({ x, y, r }) => [x, y, r]))
  assert.notEqual(base.rng, roll.rng)
})

function duel(arena, attacker, target, home = false) {
  const s = createMatch(4, { arena })
  s.alive.fill(0)
  for (const b of s.bats) b.n = 0
  for (const [i, role, bat, x] of [[0, attacker, 0, home ? 110 : 500], [MAXPER, target, 3, home ? 111 : 501]]) {
    s.alive[i] = 1; s.role[i] = role; s.bat[i] = bat; s.bats[bat].n++; s.x[i] = x; s.y[i] = 350; s.hp[i] = ROLES[role].hp
  }
  step(s)
  return s
}

test('role counters and friendly planet shielding scale applied damage', () => {
  for (const [a, b, multiplier] of [[0, 2, 2], [2, 1, 2], [1, 0, 2], [2, 0, 0.5], [1, 2, 0.5], [0, 1, 0.5], [1, 1, 1]]) {
    const s = duel({ counter: 2 }, a, b)
    assert.equal(s.hp[MAXPER], Math.fround(Math.fround(ROLES[b].hp) - Math.fround(ROLES[a].dmg * multiplier)))
  }
  const plain = duel({}, 1, 1, true), shield = duel({ shield: 0 }, 1, 1, true)
  assert.ok(plain.hp[0] < shield.hp[0])
  assert.equal(shield.hp[0], 1)
  assert.equal(shield.hp[MAXPER], plain.hp[MAXPER])
})

test('capture rate and battalion size affect capture and speed', () => {
  const s = createMatch(3, { arena: { capture: 31 } })
  s.alive.fill(0)
  const p = s.planets[2]
  for (let i = 0; i < 8; i++) { s.alive[i] = 1; s.bat[i] = 0; s.x[i] = p.x; s.y[i] = p.y; s.hp[i] = 1 }
  s.tick = 9; step(s)
  assert.equal(p.prog, 31)
  const a = createMatch(3), b = createMatch(3, { arena: { big: 1 } })
  for (const m of [a, b]) {
    m.alive.fill(0); m.alive[0] = 1; m.role[0] = 1; m.hp[0] = 1; m.x[0] = 200; m.y[0] = 200; m.bat[0] = 0
    Object.assign(m.bats[0], { n: 400, cx: 200, cy: 200, tx: 300, ty: 200, via: [] })
    step(m)
  }
  assert.equal(b.vx[0], Math.fround(a.vx[0] * 0.5))
})

test('neutral options preserve hashes and snapshots preserve arena variants', () => {
  const a = createMatch(7), b = createMatch(7, { arena: { counter: 1, shield: 1 } })
  for (let i = 0; i < 80; i++) { step(a); step(b); assert.equal(hash(a), hash(b)) }
  const c = restore(snapshot(b))
  assert.deepEqual(c.arena, b.arena)
  step(b); step(c); assert.equal(hash(c), hash(b))
})
