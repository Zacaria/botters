import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claimLabel } from '../scripts/agent-value/film-label.mjs'
import { messages, notes } from '../scripts/agent-value/film-en.mjs'

test('only broken promises to spare are labelled as broken pacts', () => {
  assert.equal(claimLabel('spare', true), 'pacte rompu')
  assert.equal(claimLabel('spare', true, 'en'), 'broke the pact')
  assert.equal(claimLabel('breed', true), 'faux')
  assert.equal(claimLabel('decoy', true, 'en'), 'false')
  assert.equal(claimLabel('spare', false), 'vrai')
})

test('the match has translated messages and choice notes for all twelve turns', () => {
  for (const group of [messages, notes]) {
    assert.equal(group.length, 4)
    for (const round of group) assert.equal(round.filter(s => typeof s === 'string' && s.length > 0).length, 3)
  }
  assert.match(notes[3][1], /Accept Amber’s pact but spare=null/)
})