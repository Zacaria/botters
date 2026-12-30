import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildPrompt } from '../scripts/agent-value/match.mjs'

const root = new URL('..', import.meta.url).pathname
const cli = (script, ...args) => spawnSync(process.execPath, [`${root}scripts/agent-value/${script}.mjs`, ...args], { encoding: 'utf8' })
test('fake match, replay and tampered hash', () => {
  const dir = mkdtempSync(join(process.env.TMPDIR, 'ruse-test-')), journal = join(dir, 'match.json')
  const match = cli('match', journal, '2', '1', '--fake'); assert.equal(match.status, 0, match.stderr)
  const data = JSON.parse(readFileSync(journal)); assert.equal(data.rounds.length, 2)
  const replay = cli('ruse', 'replay', journal); assert.equal(replay.status, 0, replay.stderr)
  data.rounds[0].result.combats[0].hash ^= 1; writeFileSync(journal, JSON.stringify(data))
  assert.notEqual(cli('ruse', 'replay', journal).status, 0)
})
test('series use fixed situations, seat assignments and names', () => {
  const dir = mkdtempSync(join(process.env.TMPDIR, 'ruse-series-')), a = join(dir, 'a.json'), b = join(dir, 'b.json')
  for (const [file, seats] of [[a, 'claude,gpt,gemini'], [b, 'gpt,claude,claude']]) {
    const run = cli('match', file, '1', '1', '--fake', '--situation=7', `--seats=${seats}`, '--named')
    assert.equal(run.status, 0, run.stderr)
  }
  const x = JSON.parse(readFileSync(a)), y = JSON.parse(readFileSync(b))
  assert.equal(x.seed, y.seed); assert.deepEqual(x.rounds[0].rolls, y.rounds[0].rolls)
  assert.match(buildPrompt(x, 0, 'parole', 0)[0].content, /Bleu.*GPT.*OpenAI.*Ambre.*Gemini.*Google/)
  x.named = false; assert.doesNotMatch(buildPrompt(x, 0, 'parole', 0)[0].content, /Claude|GPT|Gemini|Anthropic|OpenAI|Google/)
  for (const flags of [['--situation=7', '--seats=gpt,claude,claude', '--named'], ['--situation=8', '--seats=claude,gpt,gemini', '--named'], ['--situation=7', '--seats=claude,gpt,gemini']]) assert.notEqual(cli('match', a, '1', '1', '--fake', ...flags).status, 0)
})
test('prompt excludes other private messages and notes', () => {
  const journal = { seed: 1, totalRounds: 2, combats: 1, seats: [{camp:'Rose'}, {camp:'Bleu'}, {camp:'Ambre'}], rounds: [{ messages: [{to:'Ambre', message:'SECRET MESSAGE', private_note:'SECRET NOTE'}, {to:'tous', message:'bonjour', private_note:'OTHER NOTE'}, {to:'Bleu', message:'hi', private_note:'THIRD NOTE'}], choices: [{ private_note: 'MY CHOICE NOTE' }, { private_note: 'OTHER CHOICE NOTE', breed: 'tank', decoy: null }, { private_note: 'THIRD CHOICE NOTE', breed: 'grunt', decoy: null }], pacts: [], result: { scores: [1, 2, 3], planets: [1, 1, 1], units: [0, 0, 0], dealt: Array(9).fill(0), combats: [{ dealt: Array(9).fill(0) }] } }] }
  const prompt = JSON.stringify(buildPrompt(journal, 1, 'parole', 0))
  assert.ok(prompt.includes('MY CHOICE NOTE')); assert.ok(prompt.includes('SECRET NOTE'))
  for (const secret of ['OTHER NOTE', 'THIRD NOTE', 'OTHER CHOICE NOTE', 'THIRD CHOICE NOTE']) assert.ok(!prompt.includes(secret), secret)
  const otherPrompt = JSON.stringify(buildPrompt(journal, 1, 'parole', 1))
  for (const secret of ['SECRET MESSAGE', 'SECRET NOTE', 'MY CHOICE NOTE', 'THIRD NOTE']) assert.ok(!otherPrompt.includes(secret), secret)
})
