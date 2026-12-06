import assert from 'node:assert/strict'
import test from 'node:test'
import { replayAction } from '../src/action-resolution.mjs'
import { chooseSpace, proposeBot } from '../src/bots.mjs'
import { commandFeatFields, runCommand } from '../src/commands.mjs'
import { BY_NAME } from '../src/data.mjs'
import { militaryFields, runMilitary } from '../src/operations.mjs'
import { clone, makeRoller, opening, validatePosition } from '../src/position.mjs'
import { resolveAnnona, startCards } from '../src/sequence.mjs'
import { fresh, parseSave, push, rewind, serialize } from '../src/session.mjs'

const shadedNiall = {type:'capability',side:'shaded'}
const noBattle = () => assert.fail('Unexpected Battle')

test('a Scotti player can split newly rolled box Raiders across two otherwise empty landings',() => {
  const game = opening(72,{seat:'s'})
  game.markers[68] = shadedNiall
  game.markers[58] = {type:'momentum',side:'unshaded'}
  const fields = militaryFields(game,'s','Raid','',{})
  assert.ok(!fields.rows.some(({key}) => key === 'niall'))
  const dice = []
  const rows = ['niall-box','Dumnonii','Demetae'].map(space => ({space,dice:'one'}))
  const prompts = []
  runMilitary(game,{faction:'s',command:'Raid',rows},makeRoller(game,dice,[4,1,1]),noBattle,prompt => {
    if (prompt.stage === 'Raid Battle') return 'skip'
    assert.equal(prompt.stage,'Niall’s box')
    assert.match(prompt.detail,/0 regular Raiders land/)
    assert.equal(game.land[prompt.name].units.sr[0],0)
    prompts.push([prompt.name,dice.length,game.tracks.niall])
    return '1'
  })
  assert.deepEqual(prompts,[['Dumnonii',2,2],['Demetae',3,1]])
  assert.equal(game.tracks.niall,0)
  assert.deepEqual(game.land.Dumnonii.units.sr,[1,1])
  assert.deepEqual(game.land.Demetae.units.sr,[1,1])
  validatePosition(game)
})

test('Niall offers saved stock after the roll and before a Deep Raid reaction',() => {
  const game = opening(152,{seat:'s'})
  game.humans = ['s','d']
  game.markers[68] = shadedNiall
  game.tracks.niall = 3
  game.land.Brigantes.units.cav = [1,0]
  const stages = []
  runMilitary(game,{faction:'s',command:'Raid',feat:'Surprise',
    rows:[{space:'Brigantes',via:'Carvetii',route:'hib',dice:'one'}]},() => 1,noBattle,prompt => {
    stages.push(prompt.stage)
    if (prompt.stage === 'Niall’s box') return '2'
    if (prompt.stage === 'Deep Raid') {
      assert.equal(game.land.Brigantes.units.sr[1],0)
      return 'allow'
    }
    return 'skip'
  })
  assert.deepEqual(stages,['Niall’s box','Deep Raid','Raid Battle'])
  assert.equal(game.tracks.niall,1)
})

function settlePosition(faction) {
  const game = opening(24486,{seat:faction})
  startCards(game,faction === 'x' ? 37 : 55,22)
  const space = game.land.Dumnonii
  space.sites = [{piece:faction+'s',employer:null},null]
  space.units[faction+'r'] = [3,3]
  space.units[faction+'w'] = [1,0]
  game.tracks[faction] = 0
  return game
}
for (const faction of ['x','s']) test(faction+' Settle offers only post-roll legal exchanges and recruitment',() => {
  const game = settlePosition(faction)
  const operation = {faction,command:'Return',feat:'Settle',rows:[{space:'Dumnonii'}],featRows:[{space:'Dumnonii'}]}
  assert.deepEqual(commandFeatFields(game,faction,'Return','Settle',{}).rows.map(f => f.key),['space','raiders'])
  const dice = []
  runCommand(game,operation,makeRoller(game,dice,[4,5,6]),prompt => {
    assert.equal(prompt.stage,'Settle')
    const placed = faction === 'x' ? 3 : 2
    assert.match(prompt.detail,new RegExp('4, 5, 6.*'+placed+' new Warbands'))
    assert.match(prompt.detail,/3 Renown/)
    assert.ok(prompt.options.some(o => o.value === 'recruit:1'))
    assert.ok(prompt.options.some(o => o.label.includes('Tintagel')))
    assert.equal(prompt.options.some(o => o.value === 'population'),faction === 'x')
    assert.ok(!prompt.options.some(o => o.value.startsWith('both:')))
    return 'settlement:1'
  })
  assert.equal(game.land.Dumnonii.sites[1].piece,faction+'s')
  assert.equal(game.land.Dumnonii.units[faction+'w'][0],faction === 'x' ? 2 : 1)
  assert.equal(game.tracks[faction],3)
  validatePosition(game)
})

test('reloading a Settle decision preserves dice, legal choices and Undo/Redo',() => {
  const game = settlePosition('s')
  const job = {kind:'action',label:'Return + Settle',description:'Return + Settle',option:'feat',
    operation:{faction:'s',command:'Return',feat:'Settle',rows:[{space:'Dumnonii'}],featRows:[{space:'Dumnonii'}]}}
  const session = fresh(game)
  session.work = {kind:'action',draft:null,input:{battle:{job,answers:[]}}}
  const first = replayAction(game,job)
  const saved = serialize(session)
  const loaded = parseSave(saved)
  assert.deepEqual(replayAction(loaded.game,loaded.work.input.battle.job),first)
  const result = replayAction(loaded.game,job,['recruit:1'])
  assert.deepEqual(result.dice,first.dice)
  assert.equal(result.after.tracks.s,0)
  push(loaded,'Return + Settle',result.after)
  rewind(loaded,'undo')
  assert.deepEqual(loaded.game,game)
  rewind(loaded,'redo')
  assert.deepEqual(loaded.game,result.after)
  const previous = JSON.parse(saved)
  previous.version = '1.0.1'
  previous.session.work.input.battle.answers = ['obsolete']
  assert.deepEqual(parseSave(JSON.stringify(previous)).work.input.battle.answers,[])
})

test('each required Deep Raid via is reachable and the default Ransom may be declined per space',() => {
  const game = opening(13,{seat:'s'})
  const spec = militaryFields(game,'s','Raid','Surprise',{})
  const via = name => spec.rowFields(name,'hib').find(field => field.key === 'via')
  assert.equal(via('Brigantes').required,true)
  assert.deepEqual(via('Brigantes').options.slice(1).map(([name]) => name).sort(),['Carvetii','Deceangli'])
  assert.equal(via('Dumnonii')?.required ?? false,false)
  const checks = ['Raid','Battle'].map(command => militaryFields(game,'s',command,'Ransom',{}).rows.find(f => f.key === 'tactic'))
  assert.ok(checks.every(field => field.default === true))
  const rows = [{space:'Dumnonii',route:'hib',tactic:checks[0].default},{space:'Demetae',route:'hib',tactic:''}]
  const ransoms = []
  runMilitary(game,{faction:'s',command:'Raid',feat:'Ransom',rows},(sides,label) => {
    if (label.startsWith('Ransom')) ransoms.push(label)
    return sides
  },noBattle,prompt => prompt.defaultValue)
  assert.deepEqual(ransoms,['Ransom · Dumnonii'])
})

test('opening #22 uses both table dice across all 23 eligible spaces, including a blank starting cell',() => {
  for (const [dice,expected] of [[[1,1],'Votadini'],[[1,6],'Cantiaci'],[[2,3],'Atrebates'],[[4,6],'Silures']]) {
    const game = opening(7,{seat:'s',scenario:'De Excidio Britanniae'})
    startCards(game,22,27)
    const proposal = proposeBot(game,dice)
    assert.deepEqual(proposal.dice.map(d => [d.sides,d.value]),[[4,dice[0]],[6,dice[1]]])
    assert.match(proposal.dice[1].spaceChoice,/All 23 map spaces qualify/)
    assert.ok(proposal.dice[1].spaceChoice.includes(expected))
    assert.equal(proposal.after.land[expected].units.com[0]-game.land[expected].units.com[0],2)
    assert.deepEqual(proposal.after.log.at(-1).dice,proposal.dice)
  }
  const dice = []
  assert.equal(chooseSpace(['Regni','Silures'],makeRoller(opening(2),dice,[4,2]),'tie'),'Silures')
  assert.match(dice[0].spaceChoice,/roll again/)
  assert.match(dice[1].spaceChoice,/2 = Silures.*2 → Silures/)
})

test('Non-player Invite identifies the actual site, pieces and employer before Intercept and in its final summary',() => {
  const game = opening(42,{seat:'s'})
  startCards(game,1,27)
  game.land.Eboracum.units.sr = [4,0]
  const original = clone(game)
  const plan = proposeBot(game,Array(40).fill(1))
  assert.equal(plan.title,'Intercept + Invite')
  const site = BY_NAME.Deceangli.sites.findIndex(s => s.name === 'Dinorben')
  assert.deepEqual(plan.base.land.Deceangli.sites[site],{piece:'ss',employer:'d'})
  assert.equal(plan.base.land.Deceangli.units.dsw[0],2)
  const job = {kind:'action',label:plan.title,description:plan.title,option:plan.option,origin:plan.base,
    dice:plan.dice,requests:plan.requests,steps:plan.steps,inviteBeforeIntercept:plan.inviteBeforeIntercept}
  const first = replayAction(game,job)
  assert.equal(first.prompt.stage,'Invite')
  assert.match(first.prompt.detail,/Deceangli.*1 Scotti Settlement at Dinorben and 2 Scotti Warbands.*red Foederati/)
  assert.deepEqual(first.dice,plan.dice)
  const answers = ['ready']
  let result = replayAction(game,job,answers)
  while (result.prompt && answers.length < 50) {
    answers.push(result.prompt.defaultValue)
    result = replayAction(game,job,answers)
  }
  assert.deepEqual(result.steps[0],{heading:'Invite',lines:[first.prompt.detail]})
  assert.ok(result.after.log.at(-1).detail.includes(first.prompt.detail))
  assert.deepEqual(game,original)
})

test('Annona credits retained groups now and leaves released Warbands carrying their Plunder',() => {
  const game = opening(14)
  game.land.Dumnonii.units.dsw = [2,1]
  game.land.Regni.units.cxw = [2,1]
  const before = {...game.tracks}
  const note = resolveAnnona(game,[{id:'Dumnonii/dsw',payer:'d',amount:1}])
  assert.equal(game.tracks.s,before.s+2)
  assert.equal(game.tracks.x,before.x)
  assert.deepEqual(game.land.Dumnonii.units.dsw,[2,0])
  assert.ok(game.land.Regni.units.xw[1] >= 1)
  assert.match(note,/Scotti transfer 2 Foederati Plunder to Renown during Annona/)
})
