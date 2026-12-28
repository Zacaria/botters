// Does one gambit list win everywhere, and which rule change breaks that? (docs/agent-value/arene-2026-12.md)
// node scripts/agent-value/arene.mjs search  <variant> [generations]   strongest lists: each generation looks for the best answer to the current mix
// node scripts/agent-value/arene.mjs tensor  <variant> [lists] [maps]  every pair on the same held-out maps, both sides, two fight draws
// node scripts/agent-value/arene.mjs exploit <variant> [tries] [maps]  what a short search on one map finds against the best list
// node scripts/agent-value/arene.mjs prepare <variant> [maps]          what one minute of simulation on a new map is worth when the fight draw stays hidden
// node scripts/agent-value/arene.mjs report  [variant ...]             tables from the files above
// Files: docs/agent-value/raw/arene/<variant>.<step>.json. SECONDS_PER_ROUND (180), UNITS (per side; other sizes than 1200 play on sim.js, not the C port) and THREADS (8) come from the environment.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { ACTIONS, CONDITIONS, describe } from '../../sim.js'
import { run } from './native/native.mjs'
import { run as runJs } from './arena.mjs'
import { SETS } from './strategies.mjs'

export const VARIANTS = { // sim.js createMatch options.arena
  base: {},
  race: { counter: 2 }, // each side picks one unit type for its whole army
  raceleger: { counter: 1.25 }, // the same choice with a weaker advantage; reuses the lists found for `race`
  renforts: { counter: 1.5, late: true }, // the starting army stays mixed, only the units planets breed take the chosen type; reuses the lists found for `race`
  duo: { counter: 1.5, late: true }, // renforts + cible, `prepare` only: both sides keep the same unit type, so only the map can make a difference
  gros: { big: 300 }, // a battalion above 300 units slows down, to half speed at 600
  prise: { capture: 6 }, // a planet falls as fast to 8 units as to 400
  abri: { shield: 0.5 }, // units near a planet they own take half damage
  cible: {}, // a tenth condition, `planet`: the p-th planet counted from home, so a list can name a place on the map
}
const isRace = v => v.startsWith('race') || v === 'renforts'
const BREEDS = ['runner', 'grunt', 'tank'], SECONDS = +process.env.SECONDS_PER_ROUND || 180, UNITS = +process.env.UNITS || 0
const DIR = fileURLToPath(new URL('../../docs/agent-value/raw/arene/', import.meta.url)), tag = (SECONDS === 180 ? '' : `-${SECONDS}s`) + (UNITS ? `-u${UNITS}` : '')
const file = (v, step) => `${DIR}${v}${step === 'search' ? '' : tag}.${step}.json`
const load = (v, step) => JSON.parse(readFileSync(file(v, step), 'utf8'))
const save = (v, step, data) => { mkdirSync(DIR, { recursive: true }); writeFileSync(file(v, step), JSON.stringify(data) + '\n') }
const text = b => `${b.breed ? b.breed + ': ' : ''}${b.gambits.map(describe).join(' · ')}`
const same = b => (b.breed ?? '') + JSON.stringify(b.gambits.map(r => [r.if, r.then, r.p ?? CONDITIONS[r.if].p])), distinct = list => list.filter((b, i) => list.findIndex(x => same(x) === same(b)) === i) // an explicit default threshold is the same list
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1)

let rng = 20261228
const rand = () => (rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) / 4294967296, pick = a => a[Math.floor(rand() * a.length)]
// The search space is the live one: 9 conditions, 5 actions, 1 to 10 rules, thresholds on the grid search.mjs used.
const P = { bigger_enemy_near: [1, 1.3, 2, 3], planet_attacked: [150, 250, 350, 500, 800], ally_fighting: [200, 300, 450, 700, 1200], weaker_enemy_near: [0.5, 0.8, 1, 1.5, 3, 10], small: [40, 80, 120, 200, 400], big: [200, 400, 600, 900, 1500], free_planet: [200, 400, 700, 2000], enemy_planet: [200, 400, 700, 2000], always: [undefined] }
if (process.argv[3] === 'cible') P.planet = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
const rule = () => { const c = pick(Object.keys(P)), p = pick(P[c]); return { if: c, then: pick(Object.keys(ACTIONS)), ...(p !== undefined && { p }) } }
const randomBot = race => ({ gambits: Array.from({ length: 2 + Math.floor(rand() * 5) }, rule), ...(race && { breed: pick(BREEDS) }) })
function mutate(bot) {
  const b = structuredClone(bot), l = b.gambits
  if (b.breed && rand() < 0.3) { b.breed = pick(BREEDS.filter(x => x !== b.breed)); return b }
  for (let k = 1 + (rand() < 0.4) + (rand() < 0.15); k > 0; k--) {
    const i = Math.floor(rand() * l.length), m = rand()
    if (m < 0.3 && l[i].if !== 'always') l[i].p = pick(P[l[i].if])
    else if (m < 0.45) l[i].then = pick(Object.keys(ACTIONS))
    else if (m < 0.6) l[i] = { ...rule(), then: l[i].then }
    else if (m < 0.78 && l.length < 10) l.splice(Math.floor(rand() * (l.length + 1)), 0, rule())
    else if (m < 0.9 && l.length > 2) l.splice(i, 1)
    else { const j = Math.min(l.length - 1, i + 1); [l[i], l[j]] = [l[j], l[i]] }
  }
  return b
}
// One placement per game. The runs without UNITS share a placement between all lists on a map (the 3-round table needs it), so their same-winner rate rests on 40 placements only.
export const rollOf = (seed, draw) => createHash('sha256').update(`${seed}:${draw}`).digest().readUInt32BE(0) || 1
// games = [{ a, b, seed, flip, roll }] → points of a. flip = 1: a plays the right-hand side.
async function points(variant, games) {
  const small = UNITS && UNITS !== 1200
  const jobs = games.map(g => ({ seed: g.seed, seconds: SECONDS, arena: { ...VARIANTS[variant], ...(small && { units: UNITS }), ...(g.roll !== undefined && { roll: g.roll }) }, sides: g.flip ? [g.b, g.a] : [g.a, g.b] }))
  return (await (small ? runJs : run)(jobs)).map((r, k) => r.winner === null ? 0.5 : r.winner === games[k].flip ? 1 : 0)
}
// Equilibrium mix of a score matrix (M[i][j] = score of i against j), by fictitious play.
export function equilibrium(M, rounds = 20000) {
  const n = M.length, plays = new Array(n).fill(0), gain = new Array(n).fill(0); let k = 0
  for (let t = 0; t < rounds; t++) { plays[k]++; for (let i = 0; i < n; i++) gain[i] += M[i][k] - 0.5; k = gain.indexOf(Math.max(...gain)) }
  return plays.map(x => x / rounds)
}

async function search(variant, gens) {
  const race = isRace(variant), t0 = Date.now(); let sims = 0, seed = 700000
  const play = games => { sims += games.length; return points(variant, games) }
  const hand = ['pincer', 'blob', 'flanker', 'wary', 'cautious', 'greedy', 'rush'].map(name => ({ name, gambits: SETS[name].map(({ on, ...r }) => r) }))
  const known = variant === 'base' ? hand : [...distinct(load('base', 'search').pool.filter(b => b.name.startsWith('base'))).slice(0, race ? 2 : 4), ...hand.filter(b => (race ? ['pincer'] : ['pincer', 'blob', 'greedy', 'wary']).includes(b.name))]
  const pool = race ? known.flatMap(b => BREEDS.map(breed => ({ ...b, name: `${b.name}+${breed}`, breed }))) : known
  const M = pool.map(() => []), maps = [1, 2, 3, 4, 5, 6].map(k => 600000 + k), log = []
  const measure = async from => { // rows from `from` against everyone before them, on the 6 training maps, both sides
    const pairs = []; for (let i = from; i < pool.length; i++) for (let j = 0; j < i; j++) pairs.push([i, j])
    const res = await play(pairs.flatMap(([i, j]) => maps.flatMap(seed => [0, 1].map(flip => ({ a: pool[i], b: pool[j], seed, flip })))))
    pairs.forEach(([i, j], k) => { const s = mean(res.slice(k * 12, k * 12 + 12)); M[i][j] = s; M[j][i] = 1 - s }); pool.forEach((_, i) => { M[i][i] = 0.5 })
  }
  await measure(1)
  for (let g = 1; g <= gens; g++) {
    const mix = equilibrium(M), draw = () => { let r = rand(), i = 0; while (i < mix.length - 1 && (r -= mix[i]) > 0) i++; return pool[i] }
    let cands = Array.from({ length: 64 }, (_, k) => ({ bot: k % 3 ? mutate(rand() < 0.7 ? draw() : pick(pool)) : randomBot(race), pts: [] }))
    for (const [keep, games] of [[64, 2], [24, 4], [8, 12], [3, 24]]) {
      cands = cands.sort((a, b) => mean(b.pts) - mean(a.pts)).slice(0, keep)
      const batch = cands.flatMap(c => Array.from({ length: games }, (_, k) => ({ a: c.bot, b: draw(), seed: seed + (k >> 1), flip: k & 1 }))); seed += games
      const res = await play(batch); cands.forEach((c, k) => c.pts.push(...res.slice(k * games, (k + 1) * games)))
    }
    const best = cands.sort((a, b) => mean(b.pts.slice(-24)) - mean(a.pts.slice(-24)))[0], score = mean(best.pts.slice(-24))
    pool.push({ name: `${variant}${g}`, gambits: best.bot.gambits, ...(best.bot.breed && { breed: best.bot.breed }) }); M.push([]); await measure(pool.length - 1)
    log.push({ g, score, list: text(best.bot), sims, s: Math.round((Date.now() - t0) / 1000), mix: equilibrium(M).map((p, i) => [pool[i].name, +p.toFixed(2)]).filter(x => x[1] >= 0.05) })
    console.log(JSON.stringify(log.at(-1)))
  }
  const mix = equilibrium(M), rank = pool.map((b, i) => ({ ...b, mix: +mix[i].toFixed(3), mean: +mean(M[i].filter((_, j) => j !== i)).toFixed(3) })).sort((a, b) => b.mix - a.mix || b.mean - a.mean)
  save(variant, 'search', { variant, seconds: SECONDS, sims, wall: Math.round((Date.now() - t0) / 1000), log, pool: rank })
  for (const b of rank) console.log(b.name, 'mix', b.mix, 'mean', b.mean, text(b))
}

async function tensor(variant, lists, maps) {
  const all = load(isRace(variant) ? 'race' : variant, 'search').pool, byMean = [...all].sort((a, b) => b.mean - a.mean)
  const pool = distinct([...all.filter(b => b.mix >= 0.05), ...byMean]).slice(0, lists), seeds = Array.from({ length: maps }, (_, k) => 1000 + k), games = []
  for (let i = 0; i < pool.length; i++) for (let j = 0; j <= i; j++) for (const seed of seeds) for (const flip of i === j ? [0] : [0, 1]) for (const draw of [0, 1]) games.push({ i, j, seed, flip, draw })
  const res = await points(variant, games.map(g => ({ a: pool[g.i], b: pool[g.j], seed: g.seed, flip: g.flip, roll: UNITS ? rollOf([g.seed, g.i, g.j, g.flip], g.draw) : 77 + 1000 * g.draw + g.seed })))
  const T = pool.map(() => pool.map(() => seeds.map(() => [[], []]))) // T[i][j][map][side of i][draw] = points of i
  games.forEach((g, k) => { const m = g.seed - 1000; T[g.i][g.j][m][g.flip][g.draw] = res[k]; T[g.j][g.i][m][1 - g.flip][g.draw] = 1 - res[k] })
  save(variant, 'tensor', { variant, seconds: SECONDS, seeds, pool, T }); console.log(variant, 'tensor', games.length, 'rounds')
}

async function exploit(variant, tries, maps) {
  const { pool, T } = load(variant, 'tensor'), order = ranking(T), champ = pool[order[0]], second = pool[order[1]], race = isRace(variant), games = []
  for (let m = 0; m < maps; m++) for (let k = 0; k < tries; k++) games.push({ a: k % 4 ? mutate(k % 2 ? champ : pick(pool)) : randomBot(race), b: champ, seed: 3000 + m, flip: m & 1, roll: 5000 + m, m, k })
  const res = await points(variant, games), found = []
  for (let m = 0; m < maps; m++) { const k = games.findIndex((g, q) => g.m === m && res[q] === 1); if (k >= 0) found.push(games[k]) }
  const redraw = await points(variant, found.flatMap(g => [1, 2, 3, 4].map(r => ({ ...g, roll: g.roll + r * 9973 }))))
  const other = await points(variant, found.map(g => ({ ...g, b: second })))
  const out = { variant, seconds: SECONDS, tries, maps, champion: text(champ), winRate: mean(res), foundAt: found.map(g => g.k + 1), sameListNewDraw: mean(redraw), sameListOtherOpponent: mean(other), res }
  save(variant, 'exploit', out); console.log(JSON.stringify({ ...out, res: undefined }))
}

// One minute of preparation when the fight draw stays hidden: 16 lists x 4 own draws on the revealed map (64 rounds, what 8 cores play in 60 s with sim.js), the best one then meets the champion on 16 new draws.
const aimed = (bot, p) => { const at = Math.max(0, bot.gambits.findIndex(r => r.if === 'free_planet')); return { ...bot, gambits: bot.gambits.toSpliced(at, 0, { if: 'planet', then: 'go', p }).slice(0, 10) } } // the same list, sent to planet p first
async function prepare(variant, maps) {
  const { pool, T } = load(variant === 'duo' ? 'renforts' : variant, 'tensor'), all = ranking(T), champ = pool[all[0]], order = variant === 'duo' ? all.filter(i => pool[i].breed === champ.breed) : all, aims = ['cible', 'duo'].includes(variant), tries = [], finals = []
  const lists = Array.from({ length: maps }, () => [...order.slice(0, 4).map(i => pool[i]), ...Array.from({ length: 12 }, (_, k) => aims ? aimed(champ, k + 1) : k % 6 ? mutate(k % 2 ? champ : pick(pool)) : randomBot(isRace(variant)))])
  lists.forEach((l, m) => l.forEach((a, k) => { for (let d = 0; d < 4; d++) tries.push({ a, b: champ, seed: 4000 + m, flip: m & 1, roll: 100000 + 97 * d + m, m, k }) }))
  const res = await points(variant, tries), chosen = lists.map((l, m) => { const score = l.map((_, k) => mean(res.filter((_, q) => tries[q].m === m && tries[q].k === k))); return { k: score.indexOf(Math.max(...score)), seen: Math.max(...score) } })
  chosen.forEach(({ k }, m) => { for (let d = 0; d < 16; d++) for (const a of [lists[m][k], champ]) finals.push({ a, b: champ, seed: 4000 + m, flip: m & 1, roll: 900000 + 97 * d + m }) })
  const end = await points(variant, finals), out = { variant, seconds: SECONDS, maps, seen: mean(chosen.map(c => c.seen)), prepared: mean(end.filter((_, q) => !(q % 2))), champion: mean(end.filter((_, q) => q % 2)), perMap: chosen.map((c, m) => ({ ...c, list: text(lists[m][c.k]), prepared: mean(end.slice(m * 32, m * 32 + 32).filter((_, q) => !(q % 2))), champion: mean(end.slice(m * 32, m * 32 + 32).filter((_, q) => q % 2)) })) }
  save(variant, 'prepare', out); console.log(JSON.stringify({ ...out, perMap: undefined }))
}

// ---------- reading a tensor ----------
const cells = (T, i, j, ms = T[i][j].keys()) => [...ms].flatMap(m => T[i][j][m].flat())
const ranking = T => T.map((_, i) => [i, mean(T.flatMap((_, j) => j === i ? [] : cells(T, i, j)))]).sort((a, b) => b[1] - a[1]).map(x => x[0])
export function analyse({ pool, T, seeds }) {
  const n = pool.length, maps = seeds.map((_, m) => m), others = i => pool.map((_, j) => j).filter(j => j !== i)
  const S = pool.map((_, i) => pool.map((_, j) => i === j ? 0.5 : mean(cells(T, i, j)))), order = ranking(T), c = order[0]
  // best answer to the champion, chosen on half of the maps and scored on the other half
  const halves = [maps.filter(m => m % 2), maps.filter(m => !(m % 2))]
  const answer = mean(halves.map((h, k) => { const j = others(c).reduce((a, b) => mean(cells(T, b, c, h)) > mean(cells(T, a, c, h)) ? b : a); return mean(cells(T, j, c, halves[1 - k])) }))
  const cycles = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) if (i < j && i < k && S[i][j] >= 0.6 && S[j][k] >= 0.6 && S[k][i] >= 0.6) cycles.push([i, j, k].map(x => pool[x].name).join(' > '))
  // how often the winner stays the same when only the fight draw changes: 0.5 = pure luck, 1 = no luck. `close` = pairs of lists scoring 0.4 to 0.6
  const kept = [], close = []; for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) for (const m of maps) for (const f of [0, 1]) { const k = +(T[i][j][m][f][0] === T[i][j][m][f][1]); kept.push(k); if (S[i][j] >= 0.4 && S[i][j] <= 0.6) close.push(k) }
  // the player opens with the champion against each list j on each map and side; d = the draw he has seen, 1 - d = a new one
  const res = { fixed: [], blind: [], perfect: [], fixedRound: [], correctedRound: [] }
  for (const j of others(c)) for (const m of maps) for (const f of [0, 1]) for (const d of [0, 1]) {
    const first = T[c][j][m][f][d], next = T[order.find(x => x !== c && x !== j)][j][m][f]
    const best = pool.map((_, i) => i).filter(i => i !== j).reduce((a, b) => T[b][j][m][f][d] > T[a][j][m][f][d] ? b : a, c)
    res.fixed.push(first); res.blind.push(first || next[d]); res.perfect.push(Math.max(first, T[best][j][m][f][d])) // same draw every round: rounds 2 and 3 repeat, so one winning list wins the match
    if (!first) { res.fixedRound.push(T[c][j][m][f][1 - d]); res.correctedRound.push(T[best][j][m][f][1 - d]) } // after a lost round, on a new draw: stay or switch to the list that would have won
  }
  const mix = equilibrium(S)
  return { champion: pool[c].name, list: text(pool[c]), mean: mean(others(c).map(j => S[c][j])), worst: Math.min(...others(c).map(j => S[c][j])), answer, mix: mix.map((p, i) => [pool[i].name, +p.toFixed(2)]).filter(x => x[1] >= 0.05).sort((a, b) => b[1] - a[1]), cycles, sameWinner: mean(kept), sameWinnerClose: mean(close), rounds3: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, mean(v)])), S, order }
}
function report(names) {
  const f = x => x.toFixed(2)
  for (const v of names) for (const [s, u] of [[75], [180], [300], [180, 1200], [180, 300], [180, 60], [180, 12]]) {
    const path = `${DIR}${v}${s === 180 ? '' : `-${s}s`}${u ? `-u${u}` : ''}`; if (!existsSync(`${path}.tensor.json`)) continue
    const data = JSON.parse(readFileSync(`${path}.tensor.json`, 'utf8')), a = analyse(data)
    console.log(`\n## ${v}, rounds of ${s} s, ${u ?? 1200} units per side, ${data.seeds.length} maps x 2 sides x 2 draws\nchampion ${a.champion}: ${a.list}\nmean ${f(a.mean)}, worst matchup ${f(a.worst)}, best answer to it (cross-checked) ${f(a.answer)}\nequilibrium ${a.mix.map(x => x.join(' ')).join(', ')}\ncycles ${a.cycles.length}: ${a.cycles.slice(0, 4).join(' | ')}\nsame winner after a new draw ${f(a.sameWinner)}, between lists of equal strength ${f(a.sameWinnerClose)}${u ? '' : `\n3 rounds: ${Object.entries(a.rounds3).map(([k, x]) => `${k} ${f(x)}`).join(', ')}`}`)
    console.log(['', ...a.order.map(i => data.pool[i].name)].join('\t')); for (const i of a.order) console.log([data.pool[i].name, ...a.order.map(j => i === j ? '-' : f(a.S[i][j]))].join('\t'))
    if (existsSync(`${path}.exploit.json`)) { const e = JSON.parse(readFileSync(`${path}.exploit.json`, 'utf8')), at = e.foundAt.sort((x, y) => x - y); console.log(`search on one map: beaten on ${at.length}/${e.maps} maps within ${e.tries} tries, median try ${at[at.length >> 1]}, ${f(e.winRate)} of tries win; same list on a new draw ${f(e.sameListNewDraw)}, against another opponent ${f(e.sameListOtherOpponent)}`) }
    if (existsSync(`${path}.prepare.json`)) { const e = JSON.parse(readFileSync(`${path}.prepare.json`, 'utf8')); console.log(`one minute of preparation, hidden draw, ${e.maps} maps: ${f(e.seen)} in its own trials, ${f(e.prepared)} in the match; champion against itself ${f(e.champion)}`) }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [step, variant, a, b] = process.argv.slice(2)
  if (step === 'report') report(process.argv.length > 3 ? process.argv.slice(3) : Object.keys(VARIANTS))
  else if (!VARIANTS[variant]) throw new Error(`variant: ${Object.keys(VARIANTS).join(', ')}`)
  else if (step === 'search') await search(variant, +a || 4)
  else if (step === 'tensor') await tensor(variant, +a || 8, +b || 20)
  else if (step === 'exploit') await exploit(variant, +a || 32, +b || 20)
  else if (step === 'prepare') await prepare(variant, +a || 12)
  else throw new Error('step: search, tensor, exploit, prepare or report')
}
