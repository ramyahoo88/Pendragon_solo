import { BY_NAME, NAMES } from './data.mjs'
import { BattleChoice, runBattle } from './battle.mjs'
import { runCommand } from './commands.mjs'
import { eventBattleRequests, runEvent } from './events.mjs'
import { grantOperation, humanSaxonResponse, runGrantedEvent } from './grants.mjs'
import { raidBonusPlunder, runMilitary } from './operations.mjs'
import { availability, changeTrack, clone, ensure, isHumanFaction, loaded, on, plunderTo } from './position.mjs'
import { finishAction, log } from './sequence.mjs'
import { makeRoller, planBotGrant, planRaid, resolveBotRaidTarget } from './bots.mjs'

const stepText = step => typeof step === 'string' ? step : step.heading+' · '+step.lines.join(' ')

export function replayAction(state,job,answers=[]) {
  const after = clone(job.origin ?? state)
  const germanus = job.option === 'event' && (job.id ?? state.current) === 23
  const eventStep = text => germanus ? {heading:'Reinforce',lines:text.split('\n')} : text
  const data = job.steps ? [...job.steps] : job.descriptionText ? [eventStep(job.descriptionText)] : []
  const battles = []
  const dice = [...(job.dice || [])]
  const roll = makeRoller(after,dice)
  const overrides = {...job.overrides}
  let index = 0
  let lastSpace = ''
  let afterRaid = job.afterRaid
  let movementShown = false
  let option = job.option
  let description = job.description
  const reply = question => {
    const movement = question.context && !movementShown && data.find(step => step?.heading === 'Intercept movement')
    if (movement) movementShown = true
    if (index === answers.length) throw new BattleChoice({
      ...question,index,name:question.name ?? lastSpace,
      ...(movement ? {movement:movement.lines} : {}),
      progress:[...data.map(stepText),...(question.progress || [])],
    })
    const answer = answers[index++]
    if (!question.counts && !question.raidSetup) ensure(question.options.some(option => option.value === answer),'A saved tactical choice is unavailable.')
    return answer
  }
  function finishDeepRaid(config,survivors,evaded) {
    const {name,attacker,raidController,raidOpponent} = config
    const land = after.land[name]
    const emptyRaiders = evaded || BY_NAME[name].terrain === 'City' ? 0 : survivors
    const basePlunder = plunderTo(land,attacker+'r',Math.min(land.pop,emptyRaiders))
    const taken = basePlunder+raidBonusPlunder(after,name,attacker,raidController,emptyRaiders-basePlunder)
    if (raidOpponent) changeTrack(after,raidOpponent,-taken)
    if (taken) data.push('Surviving Deep Raiders take '+taken+' Plunder.')
    return taken
  }
  function fight(config) {
    lastSpace = config.name
    if (config.choice) {
      const response = reply({
        stage:config.choice === 'deep-reaction' ? 'Deep Raid' : 'Ravage',
        title:'Does '+(NAMES[config.reactionFaction] || 'the defender')+' force a Battle?',
        options:[{value:'yes',label:'Fight'},{value:'no',label:'Decline'}],defaultValue:'no',
      })
      if (response === 'no') {
        if (config.ifDeclined?.afterDeepRaid) return fight(config.ifDeclined)
        const take = config.afterDeepRaid ? finishDeepRaid(config,config.landed,false) : 0
        if (!config.ifDeclined) return null
        const fallback = config.ifDeclined
        const piece = config.attacker+'r'
        const units = fallback.attackers?.[piece]
        return fight(take && units ? {...fallback,attackers:{...fallback.attackers,[piece]:[units[0],units[1]+take]}} : fallback)
      }
    }
    if (config.source === 'Ravage') {
      for (const [key,[count,plunder]] of Object.entries(config.defenders ?? {})) {
        const land = after.land[config.name]
        const carried = Math.min(plunder,loaded(land,key))
        const empty = Math.min(count-plunder,on(land,key)-loaded(land,key))
        config = {...config,defenders:{...config.defenders,[key]:[carried+empty,carried]}}
      }
    }
    if (config.reactionFaction) data.push(NAMES[config.reactionFaction]+' forces Battle in '+config.name+'.')
    const report = runBattle(after,config,roll,reply)
    if (report.details.length) data.push({heading:'Battle in '+report.name,lines:report.details})
    if (report.field.length || report.assaults.length || report.tactics.length) {
      battles.push({name:report.name,field:report.field,assaults:report.assaults,
        ...(report.tactics.length ? {tactics:report.tactics} : {})})
    }
    if (config.afterDeepRaid) finishDeepRaid(config,Math.max(0,report.attackingRaiderSurvivors-report.attackerPlunder),report.attackerEvaded)
    return report
  }
  function fightRequests(requests) {
    for (const request of requests) {
      fight(request)
      const rest = request.remainingRaid
      if (!rest) continue
      let ransomed = rest.ransomed
      for (const target of rest.targets) {
        const landing = resolveBotRaidTarget(after,rest,target,roll,data)
        ransomed ||= Boolean(landing.ransomed)
        if (landing.battle) fight(landing.battle)
      }
      if (rest.feat === 'Ransom' && !ransomed && ['feat','limitedFeat'].includes(option)) {
        option = option === 'limitedFeat' ? 'limited' : 'command'
        description = 'Raid'
      }
    }
  }
  function saxonFollowUp() {
    lastSpace = ''
    let accepted = false
    if (isHumanFaction(after,'x')) {
      const result = humanSaxonResponse(after,roll,fight,reply)
      accepted = result.accepted
      if (result.note) data.push(result.note)
    } else if (availability(after).xr >= 10) {
      const raid = planRaid(after,'x',roll,{free:true,capOverride:4,diceOverride:3,allowedFeat:true})
      if (raid.targets?.length) {
        accepted = true
        raid.state.rng = after.rng
        Object.assign(after,raid.state)
        data.push(raid.description,...raid.notes)
        fightRequests(raid.requests)
      }
    }
    if (accepted) {
      after.eligibility = after.eligibility.filter(faction => faction !== 'x')
      overrides.x = false
    }
    after.markers[73] = {type:'capability',side:'unshaded'}
    data.push('Scotti lose their homeland access to Oceanus Septentrionalis.')
  }
  try {
    if (job.requests) {
      if (job.inviteBeforeIntercept) reply({stage:'Invite',title:'Place the Foederati before Intercept',detail:job.inviteBeforeIntercept,
        confirmLabel:'Continue to Intercept',options:[{value:'ready',label:'Ready'}],defaultValue:'ready'})
      fightRequests(job.requests)
    } else if (job.option === 'event' && job.operation.grant) {
      const grant = grantOperation(after,job.id,job.faction,job.side,job.operation.input,job.operation.restriction)
      if (grant?.owner && !isHumanFaction(after,grant.owner)) {
        const plan = planBotGrant(after,job.id,job.faction,job.side,roll,{
          recipient:grant.owner,command:grant.command,input:job.operation.input,
          blueConsent:job.operation.input.blueConsent === 'yes',
        })
        if (plan?.base) {
          const rng = after.rng
          Object.assign(after,plan.base,{rng})
          if (plan.steps) data.push(...plan.steps)
          else if (plan.description) data.push(eventStep(plan.description))
          fightRequests(plan.requests)
          afterRaid = plan.afterRaid ?? afterRaid
        } else {
          const note = runGrantedEvent(after,job.id,job.faction,job.side,{...job.operation,rows:[],featRows:[]},roll,fight,reply)
          data.push(note,NAMES[grant.owner]+' has no qualifying granted action.')
        }
      } else {
        const note = runGrantedEvent(after,job.id,job.faction,job.side,job.operation,roll,fight,reply)
        if (note) data.push(note)
      }
    } else if (job.option === 'event') {
      const requests = eventBattleRequests(after,job.id,job.faction,job.side,job.operation.input)
      const note = runEvent(after,job.id,job.faction,job.side,job.operation.input,roll)
      if (note) data.push(note)
      for (const config of requests) fight(config)
    } else if (['Battle','Intercept','Raid'].includes(job.operation.command)) {
      const note = runMilitary(after,job.operation,roll,fight,reply)
      if (note) data.push(note)
    } else {
      data.push(runCommand(after,job.operation,roll,reply))
    }
    if (afterRaid?.type === 'swift-return') {
      const {faction,name} = afterRaid
      if (on(after.land[name],faction+'r')+on(after.land[name],faction+'w')) {
        data.push(runCommand(after,{faction,command:'Return',feat:'',options:{free:true,spaceLimit:1},rows:[{space:name}]},roll))
      }
    }
    if (afterRaid?.type === 'conspiratio-barbarica' || job.id === 73 && job.operation?.grant) saxonFollowUp()
    ensure(index === answers.length,'Tactical choices no longer match the saved campaign.')
    const steps = data.filter(Boolean)
    const detail = steps.map(stepText).join(' ')
    if (job.kind === 'action') finishAction(after,option,description,detail.slice(0,2940),dice,overrides,battles)
    if (job.kind === 'sample') log(after,'Sample Battle',detail.slice(0,2940),dice,battles)
    return {after,dice,detail,battles,steps}
  } catch (error) {
    if (error instanceof BattleChoice) return {prompt:error.prompt,dice}
    throw error
  }
}
