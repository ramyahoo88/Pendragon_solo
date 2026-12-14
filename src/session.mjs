import { BY_NAME, FACTIONS, SCHEMA, VERSION } from './data.mjs'
import { ensure, inRange, isHumanFaction, opening } from './position.mjs'
import { validSaxonRaidTargets } from './grants.mjs'
import { validBattleCalculations, validateSave } from './sequence.mjs'

export const STORAGE_KEY = 'pendragon-solo.barbarian-conspiracy'
export const HISTORY_LIMIT = 10

export const fresh = (game = opening()) => ({ game, undo: [], redo: [], work: null })
export function push(session, label, after) {
  validateSave(after)
  session.undo = [...session.undo, { label, game: session.game }].slice(-HISTORY_LIMIT)
  session.game = after
  session.redo = []
  session.work = null
}
export function rewind(session, direction) {
  const stack = direction === 'undo' ? session.undo : session.redo
  const destination = direction === 'undo' ? session.redo : session.undo
  const record = stack.pop()
  if (!record) return false
  destination.push({ label:record.label, game:session.game })
  session.game = record.game
  session.work = null
  return true
}
export const serialize = session => JSON.stringify({ app:'pendragon-solo', schema:SCHEMA, version:VERSION, session })
function needsNewChoices(version,game,job) {
  if (version === VERSION) return false
  const operation = job.operation
  if (operation?.feat === 'Settle' || operation?.input?.grantFeat === 'Settle') return true
  if (['1.0.4','1.0.5','1.0.6'].includes(version)) return false
  if (!['1.0.1','1.0.2','1.0.3'].includes(version)) return true
  const raidChanged = request => request && (request.ravage || request.noAssault || ['Raid','Deep Raid','Ravage'].includes(request.source) || raidChanged(request.ifDeclined))
  if (job.requests?.some(raidChanged) || job.afterRaid?.type === 'conspiratio-barbarica' || job.id === 73 ||
      operation?.feat === 'Ravage' || operation?.input?.grantFeat === 'Ravage' ||
      operation?.grant && ['x/Raid','s/Raid'].includes(operation.input?.grant) &&
      !isHumanFaction(job.origin ?? game,operation.input.grant[0])) return true
  if (version === '1.0.3') return false
  const changedBattle = request => request && (request.surprise || request.source === 'Intercept' || changedBattle(request.ifDeclined))
  if (job.requests?.some(changedBattle) || job.decision?.rule === '§8.8.1' || operation?.feat === 'Surprise' ||
      operation?.input?.grantFeat === 'Surprise' || operation?.input?.grant === 'd/Intercept' ||
      operation?.grant && [38,57,58].includes(job.id)) return true
  if (version === '1.0.2') return false
  if (job.requests) return job.kind === 'action' && /Invite|Ransom/.test(job.description || '')
  if (operation?.feat === 'Settle' || operation?.input?.grantFeat === 'Settle') return true
  return (job.origin ?? game).markers[68]?.side === 'shaded' && (operation?.grant || operation?.command === 'Raid' && operation.faction === 's')
}
function validRemainingRaid(raid) {
  return raid && ['x','s'].includes(raid.faction) && [null,'Surprise',raid.faction==='x'?'Ravage':'Ransom'].includes(raid.feat) &&
    typeof raid.ransomed === 'boolean' && typeof raid.forceRaidBattle === 'boolean' &&
    Array.isArray(raid.targets) && inRange(raid.targets.length,1,4) &&
    raid.targets.every(target=>target && Object.hasOwn(BY_NAME,target.name) && inRange(target.dice,1,3) &&
      typeof target.route?.via === 'string' && target.route.via.length < 120 && inRange(target.route.minus,-30,60) &&
      (!target.fromNiall || raid.faction==='s' && inRange(target.fromNiall,1,30))) &&
    new Set(raid.targets.map(target=>target.name)).size === raid.targets.length
}
export function parseSave(text) {
  const data = JSON.parse(text)
  ensure(data?.app === 'pendragon-solo' && data.schema === SCHEMA, 'Choose a Pendragon companion JSON save from this version.')
  const candidate = data.session
  validateSave(candidate?.game)
  for (const direction of ['undo','redo']) {
    ensure(Array.isArray(candidate[direction]) && candidate[direction].length <= HISTORY_LIMIT, 'Invalid action history.')
    for (const record of candidate[direction]) {
      ensure(typeof record.label === 'string' && record.label.length <= 250, 'Invalid action history label.')
      validateSave(record.game)
    }
  }
  if (candidate.work !== null) {
    const work = candidate.work
    ensure(work && ['cards','action','epoch','edit'].includes(work.kind), 'Invalid pending operation.')
    ensure(work.input && typeof work.input === 'object' && JSON.stringify(work.input).length < 700000, 'Invalid pending inputs.')
    if (work.draft !== null) validateSave(work.draft,{ draft:true })
    const { editor, guide, battle, recordedBattles } = work.input
    if (recordedBattles !== undefined) ensure(work.kind === 'action' && validBattleCalculations(recordedBattles),'Invalid staged Battle calculations.')
    if (battle !== undefined) {
      const { job, answers } = battle
      ensure(job && ['action','sample','staged'].includes(job.kind) && typeof job.label === 'string' &&
        Array.isArray(answers) && answers.length <= 2500 && answers.every(answer => typeof answer === 'string' && answer.length < 80 ||
          (job.afterRaid?.type === 'conspiratio-barbarica' || job.id === 73) && validSaxonRaidTargets(answer)),
      'Invalid pending tactical choices.')
      if (job.origin) validateSave(job.origin,{draft:job.kind === 'staged'})
      if (job.requests) ensure(Array.isArray(job.requests) && job.requests.length < 70 && job.requests.every(request =>
        Object.hasOwn(BY_NAME,request.name) && FACTIONS.includes(request.attacker) && FACTIONS.includes(request.defender) &&
        (request.remainingRaid === undefined || validRemainingRaid(request.remainingRaid))),
      'Invalid pending Battle spaces.')
      if (job.steps !== undefined) ensure(Array.isArray(job.steps) && job.steps.every(step => typeof step === 'string' ||
        ['Invite','Intercept movement'].includes(step?.heading) && Array.isArray(step.lines) && step.lines.every(line => typeof line === 'string')),'Invalid action summary.')
      if (job.inviteBeforeIntercept !== undefined) ensure(typeof job.inviteBeforeIntercept === 'string','Invalid Invite instructions.')

      if (battle.raidDraft !== undefined) {
        const draft = battle.raidDraft
        ensure(draft && typeof draft === 'object' && !Array.isArray(draft) && Object.entries(draft).every(([key,value]) =>
          key === 'rows' ? inRange(value,1,4) : /^rows[0-3]-(space|route|via|tactic)$/.test(key) &&
          (typeof value === 'boolean' || typeof value === 'string' && value.length < 80)),'Invalid free Raid target draft.')
      }
      if (needsNewChoices(data.version,candidate.game,job)) {
        // The updated rules can change the sequence of tactical choices.
        // Replan prepared bot actions and retain human command inputs.
        if (job.kind === 'action' && job.requests) delete work.input.battle
        else battle.answers = []
        delete battle.countDraft
        delete battle.raidDraft
      } else if (battle.countDraft !== undefined) {
        const draft = battle.countDraft
        ensure(draft?.index === answers.length && Array.isArray(draft.values) && draft.values.length > 0 &&
          draft.values.length <= 24 && draft.values.every(value => inRange(value,0,30)), 'Invalid unconfirmed piece counts.')
      }
    }
    if (editor !== undefined) ensure(work.draft && (editor === 'tracks' || Object.hasOwn(BY_NAME,editor)), 'Invalid pending board editor.')
    if (guide !== undefined) {
      const instructions = guide?.mode === 'player-event' ? guide.player?.instructions : guide?.instructions
      ensure(work.kind === 'action' && ['guide','player-event'].includes(guide?.mode) && FACTIONS.includes(guide.faction) && typeof guide.title === 'string' &&
        Array.isArray(instructions) && instructions.every(line => typeof line === 'string') &&
        inRange(guide.rng,1,0xffffffff) && Array.isArray(guide.dice) && guide.dice.every(die => typeof die?.label === 'string' &&
          [4,6].includes(die.sides) && inRange(die.value,1,die.sides)), 'Invalid pending bot decision.')
      if (guide.mode === 'player-event') ensure(['shaded','unshaded','single'].includes(guide.player?.side) &&
        (!guide.player.recipient || FACTIONS.includes(guide.player.recipient)), 'Invalid faction receiving an Event action.')
    }
  }
  return candidate
}
