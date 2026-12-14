import assert from 'node:assert/strict'
import test from 'node:test'
import { runCommand } from '../src/commands.mjs'
import { replayAction } from '../src/action-resolution.mjs'
import { availability, clone, makeRoller, opening, validatePosition } from '../src/position.mjs'
import { startCards } from '../src/sequence.mjs'
import { fresh, parseSave, push, rewind, serialize } from '../src/session.mjs'

function position(faction = 's',available = 0) {
  const game = opening(3,{seat:faction})
  startCards(game,faction === 's' ? 55 : 37,22)
  const target = game.land.Dumnonii
  target.sites = [{piece:faction+'s',employer:null},null]
  target.units[faction+'r'] = [3,3]
  game.tracks[faction] = 0
  game.land.Demetae.units[faction+'w'][0] += availability(game)[faction+'w']-available
  validatePosition(game)
  return game
}
const operation = faction => ({faction,command:'Return',feat:'Settle',rows:[{space:'Dumnonii'}],featRows:[{space:'Dumnonii'}]})
const jobFor = faction => ({kind:'action',label:'Return + Settle',description:'Return + Settle',option:'feat',operation:operation(faction)})

for (const faction of ['s','x']) test(faction+' Settle rolls all Raiders before offering voluntary removal and then permits a Settlement exchange',() => {
  const game = position(faction)
  const dice = []
  const stages = []
  runCommand(game,operation(faction),makeRoller(game,dice,[4,5,6]),prompt => {
    stages.push(prompt.stage)
    assert.deepEqual(dice.map(die => die.value),[4,5,6])
    if (prompt.stage === 'Settle supply') {
      assert.deepEqual(prompt.supply,{requested:faction === 's' ? 2 : 3,available:0,shortfall:faction === 's' ? 2 : 3})
      assert.match(prompt.counts[0].label,/Demetae/)
      return '2'
    }
    assert.ok(prompt.options.some(choice => choice.value === 'settlement:1'))
    return 'settlement:1'
  })
  assert.deepEqual(stages,['Settle supply','Settle'])
  assert.equal(game.land.Dumnonii.sites[1].piece,faction+'s')
  assert.equal(game.land.Dumnonii.units[faction+'w'][0],0)
  assert.equal(availability(game)[faction+'w'],2)
  assert.equal(game.land.Dumnonii.units[faction+'r'][0],0)
  validatePosition(game)
})

test('partial supply limits voluntary removal to the remaining successful placements',() => {
  const game = position('s',1)
  runCommand(game,operation('s'),makeRoller(game,[],[5,5,6]),prompt => {
    if (prompt.stage === 'Settle supply') {
      assert.deepEqual(prompt.supply,{requested:3,available:1,shortfall:2})
      return '2'
    }
    return 'none'
  })
  assert.equal(game.land.Dumnonii.units.sw[0],3)
  assert.equal(game.land.Demetae.units.sw[0],9)
  assert.equal(availability(game).sw,0)
  validatePosition(game)
})

test('declining voluntary removal leaves successful placements unfilled and the donors intact',() => {
  const game = position()
  const detail = runCommand(game,operation('s'),makeRoller(game,[],[5,5,6]),prompt => prompt.stage === 'Settle supply' ? '0' : 'none')
  assert.equal(game.land.Dumnonii.units.sw[0],0)
  assert.equal(game.land.Demetae.units.sw[0],12)
  assert.equal(game.tracks.s,3)
  assert.match(detail,/3 of 3 Warbands left unplaced/)
  validatePosition(game)
})

test('failed rolls and Foederati-only supply do not offer voluntary removal',() => {
  for (const foederatiOnly of [false,true]) {
    const game = position()
    if (foederatiOnly) {
      game.land.Demetae.units.sw = [0,0]
      game.land.Demetae.units.dsw = [12,0]
    }
    const stages = []
    runCommand(game,operation('s'),makeRoller(game,[],foederatiOnly ? [5,5,6] : [1,2,4]),prompt => {
      stages.push(prompt.stage)
      return 'none'
    })
    assert.deepEqual(stages,['Settle'])
    assert.equal(game.land.Dumnonii.units.sw[0],0)
    if (foederatiOnly) assert.equal(game.land.Demetae.units.dsw[0],12)
    validatePosition(game)
  }
})

test('donor limits are validated and reusing loaded Warbands discards their Plunder after unloaded ones',() => {
  const game = position()
  game.land.Atrebates.pros = [0,0]
  game.land.Demetae.units.sw[1] = 11
  validatePosition(game)
  const before = clone(game)
  for (const invalid of ['3','-1','1,1','bad']) {
    assert.throws(() => replayAction(game,jobFor('s'),[invalid]),/Reuse at most|Choose a Warband count/)
    assert.deepEqual(game,before)
  }
  runCommand(game,operation('s'),makeRoller(game,[],[5,5,1]),prompt => prompt.stage === 'Settle supply' ? '2' : 'none')
  assert.deepEqual(game.land.Demetae.units.sw,[10,10])
  assert.deepEqual(game.land.Dumnonii.units.sw,[2,0])
  validatePosition(game)
})

test('explicit recycling is consumed once before offering remaining placements',() => {
  const game = position()
  const action = {...operation('s'),input:{recycle:'sw@Demetae=1'}}
  runCommand(game,action,makeRoller(game,[],[5,5,1]),prompt => {
    if (prompt.stage === 'Settle supply') {
      assert.deepEqual(prompt.supply,{requested:2,available:1,shortfall:1})
      return '1'
    }
    return 'none'
  })
  assert.equal(game.land.Dumnonii.units.sw[0],2)
  assert.equal(game.land.Demetae.units.sw[0],10)
  validatePosition(game)
})

test('paid recruitment offers donor-backed choices even when no Warbands are Available',() => {
  for (const take of [0,1]) {
    const game = position()
    game.land.Dumnonii.units.sr = [0,0]
    game.land.Dumnonii.units.mil = [0,0]
    game.land.Votadini.units.sr = [1,0]
    game.tracks.s = 3
    const action = {...operation('s'),rows:[{space:'Votadini'}]}
    const stages = []
    runCommand(game,action,makeRoller(game,[]),prompt => {
      stages.push(prompt.stage)
      if (prompt.stage === 'Settle') {
        assert.ok(prompt.options.some(option => option.value === 'recruit:1'))
        return 'recruit:1'
      }
      return String(take)
    })
    assert.deepEqual(stages,['Settle','Settle supply'])
    assert.equal(game.land.Dumnonii.units.sw[0],take)
    assert.equal(game.tracks.s,take ? 0 : 3)
    validatePosition(game)
  }
})

test('donor counts, rolls and post-placement choices survive save/load and Undo/Redo',() => {
  const game = position()
  const job = jobFor('s')
  const first = replayAction(game,job)
  assert.equal(first.prompt.stage,'Settle supply')
  assert.deepEqual(first.dice.map(die => die.value),[1,1,5])
  const session = fresh(game)
  session.work = {kind:'action',draft:null,input:{battle:{job,answers:[],countDraft:{index:0,values:[1]}}}}
  const restored = parseSave(serialize(session))
  assert.deepEqual(restored.work.input.battle.countDraft,{index:0,values:[1]})
  assert.deepEqual(replayAction(restored.game,job),first)
  const next = replayAction(game,job,['1'])
  assert.equal(next.prompt.stage,'Settle')
  assert.deepEqual(next.dice,first.dice)
  restored.work.input.battle.answers = ['1']
  delete restored.work.input.battle.countDraft
  const savedNext = parseSave(serialize(restored))
  assert.deepEqual(replayAction(savedNext.game,job,['1']),next)
  const result = replayAction(game,job,['1','none'])
  assert.equal(result.after.land.Dumnonii.units.sw[0],1)
  push(savedNext,'Return + Settle',result.after)
  rewind(savedNext,'undo')
  assert.deepEqual(savedNext.game,game)
  rewind(savedNext,'redo')
  assert.deepEqual(savedNext.game,result.after)
  for (const version of ['1.0.4','1.0.5','1.0.6']) {
    const old = JSON.parse(serialize(restored))
    old.version = version
    old.session.work.input.battle.answers = ['none']
    assert.deepEqual(parseSave(JSON.stringify(old)).work.input.battle.answers,[])
  }
})
