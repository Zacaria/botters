import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMatch, step, view, count, hash, snapshot, restore, setDoctrine } from '../sim.js'
import { playMatch } from '../scripts/agent-value/arena.mjs'

const base = { sides: 3, units: 300, counter: 1.5, late: true, breed: [0, 1, 2], roll: 12, seconds: 180 }
const match = extra => createMatch(42, { arena: { ...base, ...extra } })
const advance = (s, n) => { while (n--) step(s) }
const isolate = (s, distance) => {
  s.alive.fill(0)
  for (const b of s.bats) Object.assign(b, { n: 0, manual: true })
  for (const [i, bat, x] of [[0, 0, 500], [s.per, 3, 500 + distance]]) {
    s.alive[i] = 1; s.bat[i] = bat; s.role[i] = 1; s.hp[i] = 1; s.x[i] = x; s.y[i] = 350
    Object.assign(s.bats[bat], { n: 1, cx: x, cy: 350, tx: x - 100, ty: 350, via: [] })
  }
}

test('spare is unilateral: no chase but point-blank defence', () => {
  const s = match({ spare: [1, null, null] }); isolate(s, 15); step(s)
  assert.ok(s.vx[0] < 0); assert.ok(s.vx[s.per] < 0)
  isolate(s, 2); step(s); assert.ok(s.hp[s.per] < 1); assert.ok(s.hp[0] < 1)
})

test('spare excludes targets from doctrine including planets and split', () => {
  for (const cond of ['bigger_enemy_near', 'weaker_enemy_near', 'planet_attacked', 'enemy_planet', 'planet']) {
    const s = match({ spare: [1, null, null] }); isolate(s, 10)
    s.planets.forEach(p => { p.owner = -1; p.x = 1000; p.y = 650 })
    s.planets[0].x = 500; s.planets[0].y = 350
    const p = s.planets[3]; Object.assign(p, { x: 501, y: 350, owner: cond === 'planet_attacked' ? 0 : 1 })
    s.bats[0].manual = false; s.bats[0].rule = -1; setDoctrine(s, 0, [{ if: cond, then: 'go', p: cond === 'planet' ? 1 : 1000 }]); s.tick = 9; step(s)
    assert.equal(s.bats[0].rule, -1, cond)
  }
  const s = match({ spare: [1, null, null] }); s.planets.forEach(p => { p.owner = 1 }); s.planets[0].owner = 0
  setDoctrine(s, 0, [{ if: 'always', then: 'split' }]); s.tick = 9; step(s)
  assert.ok(s.bats.filter(b => b.side === 0 && b.busy).every(b => !s.planets.some(p => p.owner === 1 && p.x === b.tx && p.y === b.ty)))
})

test('decoy size, cost, conditions and reveal', () => {
  for (const [as, shown, condition] of [['big', 210, 'bigger_enemy_near'], ['small', 23, 'weaker_enemy_near']]) {
    const s = match({ decoy: [null, { bat: 0, as }, null] }); assert.equal(count(s)[1], 270)
    const b = s.bats[3]; assert.equal(b.n, 70)
    s.bats[0].cx = b.cx; s.bats[0].cy = b.cy
    assert.equal(view(s, 0).enemies.find(e => e.id === b.id).n, shown)
    assert.equal(view(s, 0).totals.camps[1].units, 200 + shown)
    assert.equal(view(s, 1).totals.camps[1].units, 270)
    for (let i = 0; i < s.N; i++) if (s.alive[i]) { if (s.bat[i] === 0) { s.x[i] = 500; s.y[i] = 350 } else if (s.bat[i] === 3) { s.x[i] = 510; s.y[i] = 350 } else s.alive[i] = 0 }
    setDoctrine(s, 0, [{ if: condition, then: 'go', p: 1 }]); s.tick = 9; step(s)
    assert.equal(s.bats[0].rule, 0)
    const enemy = s.alive.findIndex((v, i) => v && s.bat[i] === b.id), own = s.alive.findIndex((v, i) => v && s.bat[i] === 0)
    s.x[enemy] = s.x[own] + 2; s.y[enemy] = s.y[own]; step(s)
    assert.ok(b.hit >= 0); assert.equal(view(s, 0).enemies.find(e => e.id === b.id).n, b.n)
  }
})

test('dealt and race reveal survive snapshot and deterministic continuation', () => {
  const opts = { spare: [1, null, null], decoy: [null, { bat: 1, as: 'big' }, null] }, a = match(opts), b = match(opts)
  assert.deepEqual(a.dealt, Array(9).fill(0)); assert.equal(view(a, 0).totals.camps[0].race, 'runner'); assert.equal(view(a, 0).totals.camps[1].race, null)
  isolate(a, 2); step(a); assert.ok(a.dealt[1] > 0); assert.equal(view(a, 0).totals.camps[1].race, 'grunt'); assert.equal(view(a, 1).totals.camps[0].race, 'runner')
  const c = restore(snapshot(a)); assert.deepEqual(c.dealt, a.dealt); advance(a, 20); advance(c, 20); assert.equal(hash(a), hash(c)); assert.deepEqual(a.dealt, c.dealt)
  const d = match(opts); advance(b, 100); advance(d, 100); assert.equal(hash(b), hash(d))
  const result = playMatch({ seed: 42, seconds: 1, arena: { units: 30, spare: [1, null, null] }, sides: Array.from({ length: 3 }, () => ({ gambits: [{ if: 'always', then: 'hold' }] })) }); assert.equal(result.dealt.length, 9)
})

test('invalid spare and decoy values are rejected', () => {
  for (const spare of [[0], [3], [1.5], 'bad']) assert.throws(() => match({ spare }), /invalid arena spare/)
  for (const decoy of [[{ bat: 3, as: 'big' }], [{ bat: 0, as: 'huge' }], 'bad']) assert.throws(() => match({ decoy }), /invalid arena decoy/)
})
