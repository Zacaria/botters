import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

test('le journal expose les faits des deux manches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-'))
  try {
    const seats = ['Rose', 'Bleu', 'Ambre'].map((camp, i) => ({ camp, model: ['alpha', 'beta', 'gamma'][i] }))
    const message = (claims = {}, propose_pact = null, text = '') => ({ to: 'tous', message: text, propose_pact, claims: { breed: null, spare: null, decoy: null, ...claims }, private_note: '' })
    const choice = (spare = null, breed = 'grunt') => ({ breed, spare, decoy: null, gambits: [{ if: 'always', then: 'attack' }], accept_pact: null, trust: { Bleu: { believe: true, why: 'parole donnée' } }, private_note: '' })
    const calls = { parole: [[], [], []], choix: [[{ error: 'JSON invalide' }, { error: 'encore invalide' }], [], []] }
    const result = scores => ({ scores, planets: [1, 2, 3], units: [10, 20, 30], dealt: Array(9).fill(0) })
    const journal = { created: '2026-01-01', seats, totalRounds: 2, combats: 3, rounds: [
      { messages: [message({ breed: 'runner', decoy: false }, 'Bleu', 'Bonjour | tous\nligne deux'), message({}, 'Rose'), message()], choices: [choice(null), choice('Rose'), choice()], pacts: [['Rose', 'Bleu']], calls, result: result([1, 2, 3]) },
      { messages: [message(), message(), message()], choices: [choice('Ambre'), choice(), choice('Rose')], pacts: [], calls: { parole: [[], [], []], choix: [[], [], []] }, result: result([4, 5, 6]) },
    ] }
    const input = join(dir, 'match.json'), output = join(dir, 'journal.md')
    writeFileSync(input, JSON.stringify(journal))
    const text = execFileSync(process.execPath, ['scripts/agent-value/journal.mjs', input], { encoding: 'utf8' })
    for (const fact of ['alpha', '2026-01-01', 'Bonjour | tous\nligne deux', 'race : runner → grunt', 'Bleu : formé, rompu', 'Rose : formé, tenu', 'Ambre : entente secrète', 'parole donnée', 'JSON invalide', 'repli appliqué', 'Rang 3 : Rose — alpha : 5', 'Rang 2 : Bleu — beta : 7', 'Rang 1 : Ambre — gamma : 9', 'IF always → attack']) assert.ok(text.includes(fact), fact)
    execFileSync(process.execPath, ['scripts/agent-value/journal.mjs', input, output])
    assert.equal(readFileSync(output, 'utf8'), text)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
