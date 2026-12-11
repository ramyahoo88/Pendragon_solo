import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { duxTrain, proposeBot } from '../src/bots.mjs'
import { boardDiff, clone, makeRoller, validatePosition } from '../src/position.mjs'
import { fresh, parseSave, push, rewind, serialize } from '../src/session.mjs'

const load = () => JSON.parse(readFileSync(new URL('fixtures/invite-ordovices.json',import.meta.url),'utf8'))
const inviteRoll = dice => dice.find(die => die.label.endsWith('Invite nationality'))

test('the reported Invite explains Ordovices and the conversion restriction while retaining the saved action and dice',() => {
  const game = load()
  const before = clone(game)
  const plan = proposeBot(game)
  assert.equal(plan.title,'Trade')
  assert.equal(plan.after.tracks.blue,4)
  assert.equal(plan.after.rng,1484348962)
  assert.deepEqual(plan.dice.map(die => die.value),[5,3,6,3])
  assert.match(inviteRoll(plan.dice).spaceChoice,/The roll selects Scotti/)
  assert.match(inviteRoll(plan.dice).spaceChoice,/blue Scotti Foederati Settlement at Segontium in Ordovices/)
  assert.match(inviteRoll(plan.dice).spaceChoice,/Dux is a Non-player/)
  assert.match(inviteRoll(plan.dice).spaceChoice,/§8\.7\.3/)
  assert.deepEqual(boardDiff(game,plan.after).changes,[])
  assert.deepEqual(game,before)
  validatePosition(plan.after)

  const session = fresh(game)
  push(session,plan.title,plan.after)
  const restored = parseSave(serialize(session))
  assert.deepEqual(restored.game.log.at(-1).dice,plan.dice)
  rewind(restored,'undo')
  assert.deepEqual(restored.game,game)
  rewind(restored,'redo')
  assert.deepEqual(restored.game,plan.after)
})

test('a legal Invite can place a Settlement with zero Available Warbands and carries no skipped explanation',() => {
  const game = load()
  game.land.Ordovices.sites[0] = null
  const plan = proposeBot(game)
  assert.equal(plan.title,'Trade + Invite')
  assert.deepEqual(plan.after.land.Catuvellauni.sites[1],{piece:'ss',employer:'c'})
  assert.deepEqual(plan.after.land.Catuvellauni.units.csw,[0,0])
  assert.equal(inviteRoll(plan.dice).spaceChoice,undefined)
  validatePosition(plan.after)
})

test('Dux Invite names the existing red Settlement and the non-player Civitates restriction',() => {
  const game = load()
  game.tracks.red = 20
  const dice = []
  duxTrain(game,makeRoller(game,dice,Array(100).fill(1)))
  const reason = inviteRoll(dice).spaceChoice
  assert.match(reason,/red Scotti Foederati Settlement at South Cadbury in Durotriges/)
  assert.match(reason,/Civitates is a Non-player/)
  assert.match(reason,/§8\.8\.1/)
  validatePosition(game)
})

test('v1.0.5 pending tactical answers resume after the explanation update',() => {
  const source = readFileSync(new URL('fixtures/invite-ordovices.json',import.meta.url),'utf8')
  const game = JSON.parse(source)
  const job = {kind:'action',label:'Battle',description:'Battle',option:'command',faction:'c',
    requests:[{name:'Iceni',attacker:'c',defender:'s',source:'Battle'}]}
  const session = fresh(game)
  session.work = {kind:'action',draft:null,input:{battle:{job,answers:['field']}}}
  const exported = JSON.parse(serialize(session))
  exported.version = '1.0.5'
  assert.deepEqual(parseSave(JSON.stringify(exported)).work.input.battle,session.work.input.battle)
})
