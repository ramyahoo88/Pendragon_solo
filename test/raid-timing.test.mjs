import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GROUPS } from '../src/data.mjs'
import { replayAction } from '../src/action-resolution.mjs'
import { grantOperation, humanSaxonResponse } from '../src/grants.mjs'
import { militaryFields, runMilitary } from '../src/operations.mjs'
import { clone, opening, setImperium, validatePosition } from '../src/position.mjs'
import { activeFaction, finishAction, startCards } from '../src/sequence.mjs'
import { fresh, parseSave, push, rewind, serialize } from '../src/session.mjs'

const noBattle = () => assert.fail('Unexpected Battle')
function position(faction='x',seed=1041000) {
  const game = opening(seed,{seat:faction})
  for (const land of Object.values(game.land)) {
    land.units = Object.fromEntries(GROUPS.map(([key]) => [key,[0,0]]))
    land.sites.fill(null)
    land.pros = [0,0]
  }
  game.seas.brit = game.seas.hib = game.seas.germ = false
  game.land.Durotriges.pros = [2,2]
  game.land.Durotriges.units.mil = [1,0]
  startCards(game,25,22)
  while (activeFaction(game) !== faction) finishAction(game,'pass','Pass')
  return game
}
function operation(faction='x',rows=[{space:'Durotriges'}],extra={}) {
  return {faction,command:'Raid',rows:rows.map(row => ({route:faction === 'x' ? 'brit' : 'hib',dice:'one',...row})),...extra}
}
function job(op) {
  return {kind:'action',label:'Raid',description:'Raid',option:'command',faction:op.faction,operation:op}
}

test('Raid setup and Event grants defer the Battle choice for both Barbarians',() => {
  for (const faction of ['x','s']) {
    const game = position(faction)
    const fields = militaryFields(game,faction,'Raid','',{})
    assert.ok(fields.rows.every(field => !['battle','enemy'].includes(field.key)))
    const grant = grantOperation(game,52,faction,'shaded',{grant:faction+'/Raid'})
    assert.ok(grant.spec.rows.every(field => !['battle','enemy'].includes(field.key)))
  }
})

test('Saxon and Scotti Battle choices see actual landings and Plunder and override old preselection',() => {
  for (const faction of ['x','s']) for (const die of [1,4]) {
    const game = position(faction)
    const kind = faction+'r'
    game.land.Durotriges.units[kind] = [2,1]
    game.land.Durotriges.units[faction+'w'] = [1,0]
    const op = operation(faction,[{space:'Durotriges',battle:true,enemy:'absent'}])
    let asked = 0
    const battles = []
    runMilitary(game,op,() => die,config => { battles.push(config) },prompt => {
      asked++
      assert.equal(prompt.stage,'Raid Battle')
      assert.equal(prompt.name,'Durotriges')
      const plunder = Math.min(game.land.Durotriges.pop,die)
      assert.deepEqual(prompt.raid,{landed:die,plunder})
      assert.equal(game.land.Durotriges.units[kind][0],2+die)
      assert.equal(game.land.Durotriges.units[kind][1],1+plunder)
      assert.equal(game.land.Durotriges.pros.reduce((a,b) => a+b),4-plunder)
      assert.equal(prompt.defaultValue,'skip')
      return die === 1 ? 'skip' : 'd'
    })
    assert.equal(asked,1)
    assert.equal(battles.length,die === 1 ? 0 : 1)
    if (battles.length) assert.deepEqual(battles[0].attackers,{[kind]:[die,Math.min(game.land.Durotriges.pop,die)]})
    validatePosition(game)
  }
})

test('Pay all targets first, then decide Battle in each space before rolling the next',() => {
  const game = position()
  game.land.Dumnonii.units.mil = [1,0]
  game.land.Dumnonii.pros = [1,1]
  const before = game.tracks.x
  const stages = []
  runMilitary(game,operation('x',[{space:'Durotriges'},{space:'Dumnonii'}]),(_,label) => {
    assert.equal(game.tracks.x,before-2)
    stages.push(label)
    return 2
  },noBattle,prompt => { stages.push(prompt.stage+' · '+prompt.name); return 'skip' })
  assert.deepEqual(stages,['Raid · Durotriges','Raid Battle · Durotriges','Raid · Dumnonii','Raid Battle · Dumnonii'])
})

test('Battle offers each present enemy and combines Britons only before Fragmentation',() => {
  for (const fragmented of [false,true]) {
    const game = position()
    if (fragmented) setImperium(game,'f')
    game.land.Durotriges.units.cav = [1,0]
    game.land.Durotriges.units.sr = [1,0]
    runMilitary(game,operation(),() => 2,noBattle,prompt => {
      assert.deepEqual(prompt.options.map(option => option.value),fragmented ? ['skip','d','c','s'] : ['skip','d','s'])
      assert.equal(prompt.options[1].label,fragmented ? 'Battle Dux' : 'Battle Dux and Civitates')
      return 'skip'
    })
  }
})

test('No Raiders landing or no enemy present skips the Battle prompt',() => {
  for (const reason of ['no-landings','no-enemy']) {
    const game = position()
    if (reason === 'no-landings') game.markers[38] = {side:'unshaded',type:'momentum'}
    else game.land.Durotriges.units.mil = [0,0]
    runMilitary(game,operation(),() => 1,noBattle,() => assert.fail('Unexpected Battle choice'))
  }
})

test('Ravage reactions follow a declined Raid Battle and are suppressed when Saxons Battle',() => {
  for (const choice of ['skip','d']) {
    const game = position()
    game.humans = ['x','d']
    game.land.Durotriges.units.cav = [1,0]
    const stages = []
    const battles = []
    runMilitary(game,operation('x',[{space:'Durotriges',tactic:true}],{feat:'Ravage'}),() => 4,
      config => { battles.push(config) },prompt => {
        stages.push(prompt.stage)
        if (prompt.stage === 'Raid Battle') {
          assert.deepEqual(prompt.raid,{landed:4,plunder:4})
          return choice
        }
        assert.equal(prompt.stage,'Ravage')
        return 'attack'
      })
    assert.deepEqual(stages,choice === 'skip' ? ['Raid Battle','Ravage'] : ['Raid Battle'])
    assert.equal(battles[0].source,choice === 'skip' ? 'Ravage' : 'Raid')
  }
})

test('Deep Raid reaction precedes Plunder and a forced Battle does not ask for another',() => {
  for (const response of ['allow','battle']) {
    const game = position()
    game.humans = ['x','d']
    game.land.Catuvellauni.pros = [2,2]
    game.land.Catuvellauni.units.cav = [1,0]
    const stages = []
    const battles = []
    runMilitary(game,operation('x',[{space:'Catuvellauni',route:'germ',via:'Trinovantes'}],{feat:'Surprise'}),() => 2,
      config => {
        battles.push(config)
        return {attackingRaiderSurvivors:2,attackerPlunder:0,attackerEvaded:false}
      },prompt => {
        stages.push(prompt.stage)
        if (prompt.stage === 'Deep Raid') {
          assert.equal(game.land.Catuvellauni.units.xr[1],0)
          assert.deepEqual(game.land.Catuvellauni.pros,[2,2])
          return response
        }
        assert.equal(prompt.stage,'Raid Battle')
        assert.deepEqual(prompt.raid,{landed:2,plunder:2})
        return 'skip'
      })
    assert.deepEqual(stages,response === 'allow' ? ['Deep Raid','Raid Battle'] : ['Deep Raid'])
    assert.equal(battles.length,response === 'allow' ? 0 : 1)
  }
})

test('Non-player operations keep their prepared Battle choice without prompting',() => {
  const game = position('c')
  const battles = []
  runMilitary(game,operation('x',[{space:'Durotriges',battle:true,enemy:'d'}]),() => 2,
    config => { battles.push(config) },() => assert.fail('A bot was prompted'))
  assert.equal(battles[0].defender,'d')
})

test('Pending Raid choice replays the same roll after reload, and supports Undo and Redo',() => {
  const game = position()
  const original = clone(game)
  const action = job(operation())
  const first = replayAction(game,action)
  assert.equal(first.prompt.stage,'Raid Battle')
  assert.equal(first.dice.length,1)
  const session = fresh(game)
  session.work = {kind:'action',draft:null,input:{battle:{job:action,answers:[]}}}
  const saved = serialize(session)
  const restored = parseSave(saved)
  assert.deepEqual(replayAction(restored.game,restored.work.input.battle.job),first)
  const oldVersion = JSON.parse(saved)
  oldVersion.version = '1.0.0'
  oldVersion.session.work.input.battle.answers = ['obsolete-choice']
  const migrated = parseSave(JSON.stringify(oldVersion))
  assert.deepEqual(migrated.work.input.battle.answers,[])
  assert.deepEqual(replayAction(migrated.game,migrated.work.input.battle.job),first)
  const result = replayAction(game,action,['skip'])
  assert.deepEqual(result.dice,first.dice)
  assert.deepEqual(game,original)
  validatePosition(result.after)
  push(restored,'Raid',result.after)
  assert.ok(rewind(restored,'undo'))
  assert.deepEqual(restored.game,game)
  assert.ok(rewind(restored,'redo'))
  assert.deepEqual(restored.game,result.after)
})

test('Event-granted Raid asks after the landing roll',() => {
  const game = position()
  const result = replayAction(game,{kind:'action',option:'event',id:52,faction:'x',side:'shaded',description:'Mists of Avalon',
    operation:{grant:true,input:{grant:'x/Raid'},rows:[{space:'Durotriges',route:'brit',dice:'one'}],featRows:[]}})
  assert.equal(result.prompt.stage,'Raid Battle')
  assert.equal(result.dice.length,1)
  assert.ok(result.prompt.raid.landed > 0)
})

test('Conspiratio Barbarica selects all targets before rolling and then offers Battle',() => {
  const game = position()
  const stages = []
  const choices = ['', 'Durotriges', '']
  let rolls = 0
  humanSaxonResponse(game,() => { rolls++; return 2 },noBattle,prompt => {
    stages.push(prompt.stage)
    if (prompt.stage === 'Raid Battle') {
      assert.equal(rolls,3)
      assert.deepEqual(prompt.raid,{landed:6,plunder:2})
      return 'skip'
    }
    assert.equal(rolls,0)
    assert.ok(!prompt.title.includes('Battle if Raiders land'))
    return choices.shift()
  })
  assert.deepEqual(stages,['Conspiratio Barbarica','Saxon free Raid','Saxon free Raid','Raid Battle'])
})
