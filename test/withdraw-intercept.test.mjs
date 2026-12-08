import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { replayAction } from '../src/action-resolution.mjs'
import { battleForecast, runBattle } from '../src/battle.mjs'
import { proposeBot } from '../src/bots.mjs'
import { runMilitary } from '../src/operations.mjs'
import { clone, opening, validatePosition } from '../src/position.mjs'
import { startCards } from '../src/sequence.mjs'
import { fresh, parseSave, push, rewind, serialize } from '../src/session.mjs'

const ones = Array(32).fill(1)
const surprise = {name:'Regni',source:'Raid',attacker:'s',defender:'d',surprise:true}

function raidPosition(raiders) {
  const game = opening(100,{seat:'s'})
  const space = game.land.Regni
  for (const key of Object.keys(space.units)) space.units[key] = [0,0]
  if (raiders === 8) space.sites[0] = null
  space.units.sr = [raiders,0]
  space.units.mil = [raiders === 8 ? 1 : 2,0]
  validatePosition(game)
  return game
}

function oneAssault(site) {
  let attacked = false
  return prompt => {
    if (prompt.stage !== 'Assault') return prompt.defaultValue
    if (attacked) return 'none'
    attacked = true
    return String(site)
  }
}

test('eight Raiders and one Militia at a Town: compare withdrawal with the same Coup die in the field',() => {
  for (const die of [1,2,3,4,5,6]) {
    const game = raidPosition(8)
    const calls = []
    const defended = runBattle(game,surprise,(_,label) => { calls.push(label); return die },oneAssault(1))
    const field = runBattle(raidPosition(8),{...surprise,noWithdraw:true},() => die,oneAssault(1))
    assert.match(defended.tactics.join(' '),/Withdraw 1 to Noviomagus/)
    assert.equal(defended.attackerLosses,die <= 4 ? 3 : 6)
    assert.equal(field.attackerLosses,die <= 5 ? 3 : 5)
    assert.deepEqual(calls,['Coup de Main · Noviomagus'])
  }
})

test('seven Raiders against a Fort and a Town: both Militia withdraw to the Fort before the Coup roll',() => {
  for (const die of [1,2,3,4,5,6]) {
    const game = raidPosition(7)
    const report = runBattle(game,surprise,() => die,oneAssault(0))
    assert.match(report.tactics.join(' '),/Withdraw 2 to Anderida/)
    assert.equal(game.land.Regni.sites[0]?.piece ?? null,die === 1 ? null : 'fort')
    assert.equal(game.land.Regni.sites[1].piece,'town')
    assert.equal(report.attackerLosses,die === 1 ? 3 : 7)
  }
})

test('a guaranteed Event Coup never uses a hypothetical failed Coup or consumes a die',() => {
  const game = raidPosition(8)
  game.land.Regni.units.sr = [6,0]
  game.land.Regni.units.sw = [1,0]
  const report = runBattle(game,{...surprise,source:'Event Battle',onlySite:1,assumeCoup:true},
    () => assert.fail('The automatic Coup uses no die'),oneAssault(1))
  assert.ok(report.details.some(line => line.startsWith('Coup de Main succeeds')))
  assert.ok(report.details.every(line => !line.includes('withdraw')))
  assert.equal(report.attackerLosses,3)
})

function interceptPosition() {
  const game = opening(144,{seat:'s'})
  startCards(game,1,27)
  for (const land of Object.values(game.land)) {
    for (const key of ['mil','cav','dxw','dsw']) land.units[key] = [0,0]
  }
  game.land.Regni.units.sr = [6,0]
  game.land.Regni.units.mil = [4,0]
  game.land.Atrebates.units.sr = [4,0]
  game.land.Atrebates.units.cav = [3,0]
  // Keep the rolled Scotti Invite from adding a new Settlement.
  game.land.Dumnonii.sites[1] = {piece:'ss',employer:'d'}
  validatePosition(game)
  return game
}
const battleJob = plan => ({kind:'action',label:plan.title,description:plan.title,option:plan.option,
  origin:plan.base,requests:plan.requests,steps:plan.steps,dice:plan.dice,decision:plan.decision})

test('Intercept leaves two Cavalry at the four Raiders and sends one to fight alongside four local Militia',() => {
  const game = interceptPosition()
  const before = clone(game)
  const plan = proposeBot(game,ones)
  assert.equal(plan.title,'Intercept')
  assert.deepEqual(plan.base.land.Atrebates.units.cav,[2,0])
  assert.deepEqual(plan.base.land.Regni.units.cav,[1,0])
  assert.deepEqual(plan.base.land.Regni.units.mil,[4,0])
  assert.equal(game.tracks.blue-plan.base.tracks.blue,2)
  const kills = Object.fromEntries(plan.requests.map(request => [request.name,battleForecast(plan.base,request).defendingRaidersRemoved]))
  assert.deepEqual(kills,{Regni:6,Atrebates:4})
  const job = battleJob(plan)
  const answers = []
  let result = replayAction(game,job,answers)
  assert.deepEqual(result.prompt.movement,['Atrebates → Regni · 1 Cavalry'])
  while (result.prompt) {
    answers.push(result.prompt.options.some(option => option.label === 'Stand and fight') ? 'none' : result.prompt.defaultValue)
    result = replayAction(game,job,answers)
  }
  assert.deepEqual(result.after.land.Regni.units.sr,[0,0])
  assert.deepEqual(result.after.land.Atrebates.units.sr,[0,0])
  assert.deepEqual(result.steps[0],{heading:'Intercept movement',lines:['Atrebates → Regni · 1 Cavalry']})
  assert.match(result.after.log.at(-1).detail,/Atrebates → Regni · 1 Cavalry/)
  assert.deepEqual(game,before)
  validatePosition(result.after)
})

test('shaded Dux Bellorum excludes the same local Militia from planning and resolution',() => {
  const game = interceptPosition()
  game.markers[16] = {type:'momentum',side:'shaded'}
  const plan = proposeBot(game,ones)
  const kills = plan.requests.map(request => battleForecast(plan.base,request).defendingRaidersRemoved)
  assert.deepEqual(kills,[2,4])
})

test('Intercept moves a paid origin to two targets, leaves its Fort guarded, and spends only two Resources',() => {
  const game = interceptPosition()
  game.land.Atrebates.units.sr = [0,0]
  for (const name of ['Regni','Cantiaci']) {
    game.land[name].units.sr = [4,0]
    game.land[name].units.mil = [2,0]
  }
  game.tracks.blue = 2
  const plan = proposeBot(game,ones)
  assert.equal(plan.base.tracks.blue,0)
  assert.equal(plan.base.land.Atrebates.units.cav[0],1)
  const lines = plan.steps.find(step => step.heading === 'Intercept movement').lines
  assert.deepEqual(new Set(lines),new Set(['Atrebates → Regni · 1 Cavalry','Atrebates → Cantiaci · 1 Cavalry']))
  assert.deepEqual(plan.requests.map(q => battleForecast(plan.base,q).defendingRaidersRemoved),[4,4])
  validatePosition(plan.base)
})

test('bot and player moves identify Cavalry, both red Foederati nations, and carried Plunder',() => {
  const game = interceptPosition()
  game.land.Atrebates.units.sr = [0,0]
  game.land.Atrebates.units.dxw = [1,1]
  game.land.Atrebates.units.dsw = [1,0]
  game.land.Regni.units.mil = [0,0]
  const plan = proposeBot(game,ones)
  assert.deepEqual(plan.base.land.Regni.units.dxw,[1,1])
  const note = runMilitary(game,{faction:'d',command:'Intercept',rows:[{space:'Regni',origin:'Atrebates',enemy:'s',dxw:1,dsw:1,cav:1}]},
    () => 1,() => {})
  for (const text of [plan.description,note]) {
    for (const term of ['Atrebates → Regni','1 red Saxon Foederati (1 carrying Plunder)','1 red Scotti Foederati','1 Cavalry']) assert.ok(text.includes(term))
  }
  validatePosition(game)
})

test('reloading and Undo replay identical dice and withdrawals from the saved random state',() => {
  const game = raidPosition(8)
  const job = {kind:'sample',label:'Regni Raid',requests:[surprise]}
  const session = fresh(game)
  session.work = {kind:'action',draft:null,input:{battle:{job,answers:[]}}}
  const finish = state => {
    const answers = []
    let result = replayAction(state,job)
    const choose = oneAssault(1)
    while (result.prompt) {
      answers.push(choose(result.prompt))
      result = replayAction(state,job,answers)
    }
    return result
  }
  const original = finish(game)
  const restored = parseSave(serialize(session))
  assert.deepEqual(finish(restored.game),original)
  push(restored,'Regni Raid',original.after)
  rewind(restored,'undo')
  assert.deepEqual(finish(restored.game),original)
  assert.deepEqual(original.dice.map(die => die.label),['Coup de Main · Noviomagus'])
})

test('v1.0.2 saves keep the committed position and unrelated tactical answers and replan a pending Intercept',() => {
  const game = interceptPosition()
  const session = fresh(game)
  session.work = {kind:'action',draft:null,input:{battle:{job:battleJob(proposeBot(game,ones)),answers:['none']}}}
  const old = JSON.parse(serialize(session))
  old.version = '1.0.2'
  const restored = parseSave(JSON.stringify(old))
  assert.deepEqual(restored.game,game)
  assert.equal(restored.work.input.battle,undefined)
  const saved = old.session.work.input.battle
  saved.job = {kind:'sample',label:'Ordinary Battle',requests:[{name:'Regni',attacker:'d',defender:'s',source:'Battle'}]}
  assert.deepEqual(parseSave(JSON.stringify(old)).work.input.battle.answers,['none'])
  saved.job.requests[0].surprise = true
  assert.deepEqual(parseSave(JSON.stringify(old)).work.input.battle.answers,[])
})

test('upgrading a v1.0.4 Intercept resumes the same tactical choice with the same dice',() => {
  const game = interceptPosition()
  const job = battleJob(proposeBot(game,ones))
  const first = replayAction(game,job).prompt
  const answers = [first.defaultValue]
  const expected = replayAction(game,job,answers)
  assert.ok(expected.prompt)
  const session = fresh(game)
  session.work = {kind:'action',draft:null,input:{battle:{job,answers}}}
  const saved = {...JSON.parse(serialize(session)),version:'1.0.4'}
  const loaded = parseSave(JSON.stringify(saved))
  assert.deepEqual(loaded,session)
  const pending = loaded.work.input.battle
  assert.deepEqual(replayAction(loaded.game,pending.job,pending.answers),expected)
})

test('a nine-space Intercept can remove all 49 targeted Raiders using five paid origins',() => {
  const url = new URL('./fixtures/intercept-nine-spaces.json',import.meta.url)
  const game = JSON.parse(readFileSync(url,'utf8'))
  validatePosition(game)
  const plan = proposeBot(game,[],{blueConsent:false,reinforceConsent:true})
  assert.equal(plan.title,'Intercept')
  assert.equal(plan.requests.length,9)
  assert.equal(plan.requests.reduce((n,request) => n+battleForecast(plan.base,request).defendingRaidersRemoved,0),49)
  assert.equal(game.tracks.blue-plan.base.tracks.blue,10)
  validatePosition(plan.base)
})

test('Ravage keeps non-player Cavalry in the field while human defenders retain their Withdrawal choice',() => {
  function position(seat) {
    const game = opening(282929,{seat})
    for (const land of Object.values(game.land)) land.units.cav = [0,0]
    const space = game.land.Regni
    for (const key of Object.keys(space.units)) space.units[key] = [0,0]
    space.units.xr = [10,0]
    space.units.cav = [2,0]
    validatePosition(game)
    return game
  }
  const battle = {name:'Regni',source:'Raid',attacker:'x',defender:'d'}
  const ordinary = runBattle(position('x'),battle,()=>1,q=>q.defaultValue)
  assert.ok(ordinary.tactics.some(line=>line.includes('Withdraw 2 to Anderida')))
  for (const barred of [{ravage:true},{noAssault:true}]) {
    const result = runBattle(position('x'),{...battle,...barred},()=>1,q=>q.defaultValue)
    assert.ok(result.tactics.every(line=>!line.includes('Withdrawal')))
    assert.equal(result.assaults.length,0)
    assert.equal(result.attackerLosses,4)
  }
  const player = runBattle(position('d'),{...battle,ravage:true},()=>1,q=>q.stage==='Withdrawal' ? 'all-0' : q.defaultValue)
  assert.ok(player.details.some(line=>line.includes('2 defending Units withdraw')))
})

test('shaded Dubglas River doubles the Cavalry needed to Intercept four Raiders in Cantiaci',() => {
  for (const shaded of [false,true]) {
    const game = interceptPosition()
    for (const land of Object.values(game.land)) for (const key of ['sr','mil','cav']) land.units[key] = [0,0]
    game.land.Regni.units.cav = [6,0]
    game.land.Cantiaci.units.sr = [4,0]
    if (shaded) game.markers[46] = {type:'capability',side:'shaded'}
    const plan = proposeBot(game,ones)
    assert.equal(plan.base.land.Cantiaci.units.cav[0],shaded ? 4 : 2)
    assert.equal(battleForecast(plan.base,plan.requests[0]).defendingRaidersRemoved,4)
    validatePosition(plan.base)
  }
})
