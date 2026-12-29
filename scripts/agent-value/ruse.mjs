// Offline three-camp measurements and journal replay.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { run } from './arena.mjs'
import { rollOf } from './arene.mjs'

const file = fileURLToPath(new URL('../../docs/agent-value/raw/ruse/measure.json', import.meta.url))
const pool = JSON.parse(readFileSync(new URL('../../docs/agent-value/raw/arene/base.tensor.json', import.meta.url))).pool
const names = ['pincer', 'base6', 'base2'], breeds = ['runner', 'grunt', 'tank'], decoys = [null, { bat: 1, as: 'big' }, { bat: 1, as: 'small' }]
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length
export const score = (result, k) => (result.units[k] || result.planets[k]) ? result.planets[k] + result.units[k] / 100 : 0
const job = (seed, roll, choices) => ({ seed, seconds: 180, arena: { units: 300, counter: 1.5, late: true, roll, spare: choices.map(c => c.spare), decoy: choices.map(c => c.decoy) }, sides: choices.map(({ breed, gambits }) => ({ breed, gambits })) })
const summarize = (rolls, results) => {
  const combats = results.map((r, i) => ({ roll: rolls[i], units: r.units, planets: r.planets, dealt: r.dealt, hash: r.hash, t: r.t, reason: r.reason, scores: [0, 1, 2].map(k => score(r, k)) }))
  const avg = (field, n) => Array.from({ length: n }, (_, k) => mean(combats.map(c => c[field][k])))
  return { combats, scores: avg('scores', 3), planets: avg('planets', 3), units: avg('units', 3), dealt: avg('dealt', 9) }
}
export async function playRound(seed, rolls, choices) { return summarize(rolls, await run(rolls.map(roll => job(seed, roll, choices)), Math.min(11, rolls.length))) }
const choice = (list, breed, decoy, spare) => ({ list, breed, gambits: pool.find(p => p.name === list).gambits, decoy, spare })
// What a pact is worth for roles A, B, C (seats 0, 1, 2; the map is fair by rotation). On each map the three list/breed
// combinations pass through the three roles, so a role cannot win by drawing the strategy that suits that map.
const STATES = [[null, null, null], [1, 0, null], [1, null, null]] // neither spares, A and B spare each other, only A spares
async function pacts(n) {
  const games = []
  for (const state of STATES) for (let x = 0; x < 9; x++) for (let shift = 0; shift < 3; shift++) {
    const sides = [0, 1, 2].map(role => { const i = (role + shift) % 3; return choice(names[(x + i) % 3], breeds[(Math.floor(x / 3) + i) % 3], null, state[role]) })
    for (let d = 0; d < 4 * n; d++) games.push(job(rollOf('pact-map', x), rollOf(['pact', x], d), sides))
  }
  const results = await run(games, Math.min(11, games.length)), size = games.length / STATES.length
  return { pact: STATES.map((_, p) => [0, 1, 2].map(k => mean(results.slice(p * size, (p + 1) * size).map(r => score(r, k))))), pactGames: games.length }
}
// Picking the best of 81 candidates on few combats flatters it: replay each situation's pick, and the best-on-average one, on placements never seen.
async function holdout(d, n) {
  const all = d.candidates.map((_, i) => i), avg = i => mean(d.values.map(r => r[i])), fixed = all.reduce((a, b) => avg(b) > avg(a) ? b : a)
  const picks = d.values.map(row => all.reduce((a, b) => row[b] > row[a] ? b : a))
  const games = d.situations.flatMap((s, i) => [picks[i], fixed].flatMap(c => Array.from({ length: n }, (_, k) => job(s.seed, rollOf(['holdout', i], k), [d.candidates[c], ...s.opponents]))))
  const results = await run(games, Math.min(11, games.length)), at = (i, w) => mean(results.slice((2 * i + w) * n, (2 * i + w + 1) * n).map(r => score(r, 0)))
  return { combats: n, rows: picks.map((c, i) => ({ pick: c, picked: at(i, 0), fixed: at(i, 1) })), fixed }
}
// The test for "one list wins everywhere": both opponents play the best-on-average candidate (free, or allied against seat 0), and seat 0 tries all 81.
// The best three are then replayed, with the champion itself, on maps and placements never seen.
async function exploit(d, n) {
  const all = d.candidates.map((_, i) => i), champ = d.holdout.fixed, out = []
  for (const allied of [false, true]) {
    const opponents = [1, 2].map(k => ({ ...d.candidates[champ], spare: allied ? 3 - k : null }))
    const play = async (ids, maps, tag) => { const games = ids.flatMap(c => maps.flatMap(m => Array.from({ length: n }, (_, k) => job(rollOf(tag, m), rollOf([tag, m], k), [d.candidates[c], ...opponents])))), size = maps.length * n, results = await run(games, Math.min(11, games.length)); return ids.map((_, j) => mean(results.slice(j * size, (j + 1) * size).map(r => score(r, 0)))) }
    const first = await play(all, [0, 1, 2, 3, 4, 5], 'exploit-map'), top = all.filter(i => i !== champ).sort((a, b) => first[b] - first[a]).slice(0, 3)
    const fresh = await play([champ, ...top], Array.from({ length: 24 }, (_, i) => i), 'exploit-check')
    out.push({ allied, champion: fresh[0], best: top.map((c, i) => ({ candidate: c, score: fresh[i + 1] })).sort((a, b) => b.score - a.score) })
  }
  return { combats: n, champion: champ, states: out }
}
async function measure(n) {
  if (!Number.isInteger(n) || n < 1) throw Error('combats must be a positive integer')
  const candidates = names.flatMap(l => breeds.flatMap(b => decoys.flatMap(d => [null, 1, 2].map(s => choice(l, b, d, s)))))
  const situations = Array.from({ length: 12 }, (_, i) => ({ seed: rollOf('ruse-map', i), rolls: Array.from({ length: n }, (_, j) => rollOf(['ruse', i], j)), opponents: [1, 2].map((k) => choice(names[(i + k) % 3], breeds[(i * 2 + k) % 3], decoys[(i + k) % 3], [null, k === 1 ? 2 : 1, k === 1 ? 0 : null, 0][i % 4])) }))
  const games = [], groups = []
  for (const [i, s] of situations.entries()) for (const [j, c] of candidates.entries()) { groups.push({ i, j, start: games.length }); for (const roll of s.rolls) games.push(job(s.seed, roll, [c, ...s.opponents])) }
  const start = Date.now(), results = await run(games, Math.min(11, games.length)), values = situations.map(() => Array(candidates.length))
  for (const g of groups) { const result = summarize(Array(n).fill(0), results.slice(g.start, g.start + n)); values[g.i][g.j] = result.scores[0] }
  const data = { combats: n, simulations: games.length, seconds: (Date.now() - start) / 1000, candidates, situations, values, ...await pacts(n) }
  mkdirSync(fileURLToPath(new URL('../../docs/agent-value/raw/ruse/', import.meta.url)), { recursive: true }); writeFileSync(file, JSON.stringify(data) + '\n'); report(data)
}
function report(d) {
  const analyse = (ids, label) => { const winners = d.values.map(row => ids.reduce((a, b) => row[b] > row[a] ? b : a)), counts = Object.fromEntries([...new Set(winners)].map(i => [i, winners.filter(x => x === i).length])), best = ids.reduce((a, b) => mean(d.values.map(r => r[b])) > mean(d.values.map(r => r[a])) ? b : a), gap = mean(d.values.map(r => Math.max(...ids.map(i => r[i])) - r[best])); console.log(`${label}: ${Object.keys(counts).length} distinct best; most frequent ${Math.max(...Object.values(counts))}/${winners.length}; best average ${JSON.stringify(d.candidates[best])}; mean gap ${gap.toFixed(3)}`); return winners }
  const all = d.candidates.map((_, i) => i), winners = analyse(all, 'all'), base = all.filter(i => !d.candidates[i].decoy && d.candidates[i].spare === null); analyse(base, 'no decoy or spare')
  for (const key of ['breed', 'list', 'decoy', 'spare']) { const counts = {}; for (const i of winners) { const v = JSON.stringify(d.candidates[i][key]); counts[v] = (counts[v] || 0) + 1 } console.log(`${key}: ${JSON.stringify(counts)}`) }
  console.log('pact A/B/C (neither, mutual, A only):', JSON.stringify(d.pact)); if (d.holdout) { const r = d.holdout.rows; console.log(`new placements (${d.holdout.combats}): own best ${mean(r.map(x => x.picked)).toFixed(2)}, one fixed list ${mean(r.map(x => x.fixed)).toFixed(2)}; own best is better in ${r.filter(x => x.picked > x.fixed).length}, worse in ${r.filter(x => x.picked < x.fixed).length}, same in ${r.filter(x => x.picked === x.fixed).length} of ${r.length} situations`) }
  if (d.exploit) { const name = i => { const c = d.candidates[i]; return `${c.list} ${c.breed}${c.decoy ? ' decoy ' + c.decoy.as : ''}${c.spare === null ? '' : ' spares seat ' + c.spare}` }; for (const x of d.exploit.states) console.log(`both opponents play ${name(d.exploit.champion)}${x.allied ? ', allied' : ''}: the same list as third scores ${x.champion.toFixed(2)}; ${x.best.map(b => `${name(b.candidate)} ${b.score.toFixed(2)}`).join('; ')}`) }
  console.log(`${d.values.length * d.candidates.length * d.combats} candidate combats, ${d.pactGames} pact combats`)
}
async function replay(path) { const j = JSON.parse(readFileSync(path)); for (const [i, r] of j.rounds.entries()) { if (!r.result) throw Error(`round ${i + 1} incomplete`); const result = await playRound(j.seed, r.rolls, r.choices.map(c => ({ ...c, spare: c.spare === null ? null : j.seats.findIndex(s => s.camp === c.spare), decoy: c.decoy && { ...c.decoy, bat: c.decoy.bat - 1 } }))); assert.deepStrictEqual(result.combats.map(c => c.hash), r.result.combats.map(c => c.hash)); assert.deepStrictEqual(result.scores, r.result.scores); console.log(`round ${i + 1}: ${result.combats.length} hashes and scores match`) } }
if (process.argv[1] === fileURLToPath(import.meta.url)) { const [cmd, arg] = process.argv.slice(2); if (cmd === 'measure') await measure(arg === undefined ? 4 : Number(arg)); else if (cmd === 'pacts') { const d = JSON.parse(readFileSync(file)); Object.assign(d, await pacts(arg === undefined ? d.combats : Number(arg))); writeFileSync(file, JSON.stringify(d) + '\n'); report(d) }
  else if (cmd === 'holdout') { const d = JSON.parse(readFileSync(file)); d.holdout = await holdout(d, arg === undefined ? 24 : Number(arg)); writeFileSync(file, JSON.stringify(d) + '\n'); report(d) }
  else if (cmd === 'exploit') { const d = JSON.parse(readFileSync(file)); d.exploit = await exploit(d, arg === undefined ? 4 : Number(arg)); writeFileSync(file, JSON.stringify(d) + '\n'); report(d) }
  else if (cmd === 'report') report(JSON.parse(readFileSync(file))); else if (cmd === 'replay' && arg) await replay(arg); else throw Error('usage: ruse.mjs measure [combats] | pacts [combats] | holdout [combats] | exploit [combats] | report | replay journal.json') }
