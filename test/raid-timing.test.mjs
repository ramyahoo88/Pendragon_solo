import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runBattle } from '../src/battle.mjs'
import { planRaid } from '../src/bots.mjs'
import { GROUPS } from '../src/data.mjs'
import { replayAction } from '../src/action-resolution.mjs'
import { grantOperation, humanSaxonResponse } from '../src/grants.mjs'
import { militaryFields, runMilitary } from '../src/operations.mjs'
import { availability, clone, opening, setImperium, validatePosition } from '../src/position.mjs'
import { activeFaction, finishAction, startCards } from '../src/sequence.mjs'
import { fresh, parseSave, push, rewind, serialize } from '../src/session.mjs'

const noBattle = () => assert.fail('Unexpected Battle')
function position(faction='x',seed=1041000,current=25,actor=faction) {
  const game = opening(seed,{seat:faction})
  for (const land of Object.values(game.land)) {
    land.units = Object.fromEntries(GROUPS.map(([key]) => [key,[0,0]]))
    land.sites.fill(null)
    land.pros = [0,0]
  }
  game.seas.brit = game.seas.hib = game.seas.germ = false
  game.land.Durotriges.pros = [2,2]
  game.land.Durotriges.units.mil = [1,0]
  startCards(game,current,22)
  while (activeFaction(game) !== actor) finishAction(game,'pass','Pass')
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
  const choices = ['', [{space:'Durotriges'}]]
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
  assert.deepEqual(stages,['Conspiratio Barbarica','Saxon free Raid','Raid Battle'])
})

test('a granted non-player Raid uses all four Assault casualties at its next landing',() => {
  const game = position('s',1000001,37)
  game.land.Durotriges.units.mil = [0,0]
  game.land.Durotriges.pros = [2,1]
  game.land.Regni.sites[1] = {piece:'town',employer:null}
  game.land.Regni.pros = [2,2]
  game.land.Atrebates.pros = [1,1]
  game.land.Iceni.units.xr = [17,0]
  const action = {kind:'action',label:'Bryneich',description:'Bryneich',option:'event',id:37,faction:'s',side:'shaded',
    operation:{grant:true,input:{grant:'x/Raid'},rows:[],featRows:[]}}
  const before = clone(game)
  const result = replayAction(game,action)
  assert.equal(availability(game).xr,8)
  assert.deepEqual(result.after.land.Regni.units.xr,[1,1])
  assert.equal(result.after.land.Regni.sites[1],null)
  assert.equal(result.after.land.Durotriges.units.xr[0],7)
  assert.equal(availability(result.after).xr,0)
  assert.ok(result.detail.indexOf('Town falls') < result.detail.indexOf('Durotriges · Oceanus'))
  assert.deepEqual(game,before)
  validatePosition(result.after)
})

test('a player counterattack changes the next non-player landing, including after save and Undo',() => {
  const game = position('d',1000001,25,'x')
  game.land.Durotriges.units.mil = [0,0]
  game.land.Durotriges.pros = [2,1]
  game.land.Regni.pros = [2,2]
  game.land.Regni.units.cav = [2,0]
  game.land.Iceni.units.xr = [23,0]
  game.tracks.prestige = 80
  const plan = planRaid(game,'x',sides => sides===4 ? 2 : 1,
    {free:true,onlyTargets:name=>['Regni','Durotriges'].includes(name)})
  const action = {kind:'action',label:'Raid + Ravage',description:'Raid + Ravage',option:'feat',faction:'x',
    origin:plan.state,requests:plan.requests,descriptionText:plan.notes.join(' ')}
  assert.equal(plan.feat,'Ravage')
  assert.deepEqual(plan.targets.map(target=>target.rolls),[[2,2,2],undefined])
  assert.equal(plan.state.land.Durotriges.units.xr[0],0)
  const session = fresh(game)
  session.work = {kind:'action',input:{battle:{job:action,answers:[]}},draft:null}
  const reopened = parseSave(serialize(session))
  const {job:savedJob} = reopened.work.input.battle
  const openingPrompt = replayAction(game,action)
  assert.equal(openingPrompt.prompt.stage,'Ravage')
  assert.deepEqual(replayAction(reopened.game,savedJob),openingPrompt)
  function finish(choice) {
    const answers = [choice]
    let result = replayAction(reopened.game,savedJob,answers)
    while (result.prompt) {
      answers.push(result.prompt.defaultValue)
      result = replayAction(reopened.game,savedJob,answers)
    }
    validatePosition(result.after)
    return result
  }
  const declined = finish('no')
  const fought = finish('yes')
  assert.equal(declined.after.land.Durotriges.units.xr[0],0)
  assert.equal(fought.after.land.Durotriges.units.xr[0],2)
  assert.deepEqual(reopened.work.input.battle.job,action)
  push(reopened,'Raid + Ravage',fought.after)
  assert.ok(rewind(reopened,'undo'))
  assert.deepEqual(finish('yes'),fought)
  assert.equal(parseSave(JSON.stringify({...JSON.parse(serialize(session)),version:'1.0.3'})).work.input.battle,undefined)
})

test('player Raid supply counts earlier Field Battle casualties before offering donors',() => {
  const game = position('x')
  game.land.Durotriges.units.mil = [0,0]
  game.land.Durotriges.units.cav = [2,0]
  game.land.Iceni.units.xr = [23,0]
  const raid = job(operation('x',[{space:'Durotriges'},{space:'Regni',dice:'full'}]))
  const first = replayAction(game,raid)
  assert.equal(first.prompt.raid.landed,2)
  assert.deepEqual(replayAction(game,raid,['skip']).prompt.supply,{requested:7,available:0,shortfall:7})
  const afterFight = replayAction(game,raid,['d','none'])
  assert.deepEqual(afterFight.prompt.supply,{requested:7,available:2,shortfall:5})
})

test('the grouped free Raid validates distinct targets, routes, and the single Surprise limit before rolling',() => {
  const game = position()
  const before = clone(game)
  const tryRows = rows => humanSaxonResponse(game,()=>assert.fail('Premature Raid roll'),noBattle,
    prompt=>prompt.raidSetup ? rows : 'Surprise')
  const repeated = [{space:'Durotriges'},{space:'Durotriges'}]
  assert.throws(()=>tryRows(repeated),/only once/)
  assert.throws(()=>tryRows([{space:'Durotriges',route:'wall'}]),/legal Raid route/)
  assert.throws(()=>tryRows([{space:'Regni',tactic:'yes'},{space:'Durotriges',tactic:'yes'}]),/one space/)
  assert.throws(()=>tryRows([]),/one to four/)
  assert.deepEqual(game,before)
})

test('later landings use the remaining Forts on the chosen patrolled coast',() => {
  for (const assault of [false,true]) {
    const game = position()
    game.land.Durotriges.units.mil = [0,0]
    game.land.Regni.sites[0] = {piece:'fort',employer:null}
    game.seas.brit = true
    const raid = operation('x',['Regni','Durotriges'].map(space=>({space,dice:'full'})))
    const roll = ()=>4
    const reply = q=>q.stage === 'Raid Battle' && assault ? 'd' : q.stage === 'Assault' ? '0' : q.defaultValue
    runMilitary(game,raid,roll,config=>runBattle(game,config,roll,reply),reply)
    assert.equal(game.land.Durotriges.units.xr[0],assault ? 12 : 11)
    validatePosition(game)
  }
})
