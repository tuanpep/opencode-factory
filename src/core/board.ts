import { tracker } from './tracker.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pendingApprovals, requestApproval, settleApproval } from './approvals.ts'
import { isIssueID } from './beads.ts'
import { readFactoryConfig } from './config.ts'
import { appendFactoryEvent } from './state.ts'
import { INJECTION_LABEL, issueInjectionFlags } from './untrusted.ts'
import {
  errorMessage,
  isRecord,
  type Actor,
  type AppendEvent,
  type ApprovalChannel,
  type BeadsClient,
  type Clock,
  type Phase,
  type PhaseSpec,
  type Rating,
  type RatingName,
  type Report,
  type ReportTool,
  type Transition,
} from './types.ts'

// The Factory board, after Mastra Factory's Work board (Apache-2.0; see opencode-workflow/LICENSE-MASTRA).
// Intake is resting: only a person moves an issue out of it, so every intake outcome asks for approval.
// Each working phase ends with one outcome. `approve` outcomes wait for a person through the host permission prompt.
// `exit` names the tool that alone may report the outcome: a plan leaves planning only through submit_plan,
// and a review ends only through factory_record_review_verdict.
const done: Transition = { label: 'Already done; nothing to build', to: 'done', approve: true }
const cancel: Transition = { label: 'Not worth doing', to: 'canceled', approve: true }
const rest: Transition = { label: 'Needs a person before work can go on', to: 'intake' }

export const BOARD: Record<Phase, PhaseSpec> = {
  intake: {
    name: 'Intake',
    kind: 'resting',
    outcomes: { advance: { label: 'Go ahead and plan', to: 'planning', approve: true }, done, cancel },
  },
  triage: {
    name: 'Triage',
    kind: 'working',
    outcomes: { advance: { label: 'Worth fixing; plan it', to: 'planning' }, rest, done, cancel },
  },
  planning: {
    name: 'Planning',
    kind: 'working',
    outcomes: { advance: { label: 'Plan approved', to: 'building', approve: true, exit: 'submit_plan' }, rest, done, cancel },
  },
  building: {
    name: 'Building',
    kind: 'working',
    outcomes: {
      review: { label: 'Change ready for review', to: 'review' },
      replan: { label: 'The plan proved wrong', to: 'planning' },
      done,
      cancel,
    },
  },
  review: {
    name: 'Review',
    kind: 'working',
    outcomes: {
      approve: { label: 'Review approved the change', to: 'done', approve: true, exit: 'factory_record_review_verdict' },
      'request-changes': { label: 'Review found blocking problems', to: 'building', exit: 'factory_record_review_verdict' },
      rest,
      replan: { label: 'The plan proved wrong', to: 'planning' },
      cancel,
    },
  },
  done: { name: 'Done', kind: 'terminal', outcomes: {} },
  canceled: { name: 'Canceled', kind: 'terminal', outcomes: {} },
}

export const PHASES = Object.keys(BOARD) as Phase[]
export const OPEN_PHASES: Phase[] = PHASES.filter((phase) => BOARD[phase].kind !== 'terminal')
// Labels written before the Mastra-aligned names. They are read as the new phase and replaced on the next move.
const LEGACY_PHASES: Record<string, Phase> = { plan: 'planning', build: 'building' }
export const RATINGS: Record<RatingName, readonly string[]> = {
  severity: ['low', 'medium', 'high', 'critical'],
  effort: ['low', 'medium', 'high'],
  impact: ['low', 'medium', 'high'],
}
const artifactPattern = /^(?!\.git\/)(?:\.?[a-z0-9_-]+\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.md$/i

export function isPhase(value: unknown): value is Phase {
  return typeof value === 'string' && Object.hasOwn(BOARD, value)
}

export function isOpenPhase(value: unknown): value is Phase {
  return isPhase(value) && OPEN_PHASES.includes(value)
}

export interface CurrentPhase {
  /** The phase name; an unknown `factory:` label yields a name that is not a board phase. */
  phase: string
  label: string
}

// The issue's phase and the label that carries it.
export function currentPhase(labels: unknown): CurrentPhase | undefined {
  const found = (Array.isArray(labels) ? labels : []).filter((label): label is string => typeof label === 'string' && label.startsWith('factory:'))
  if (found.length > 1) throw new Error(`Beads issue carries several Factory phases (${found.join(', ')}); keep one factory:<phase> label and retry.`)
  const label = found[0]
  if (label === undefined) return undefined
  const name = label.slice(8)
  return { phase: LEGACY_PHASES[name] ?? name, label }
}

export function phaseOf(labels: unknown): string | undefined {
  return currentPhase(labels)?.phase
}

export function phaseOutcomes(phase: string): string[] {
  return isPhase(phase) ? Object.keys(BOARD[phase].outcomes) : []
}

export function describeBoard(): string {
  return OPEN_PHASES.map((phase) => `${phase} → ${phaseOutcomes(phase).join(' | ')}`).join('; ')
}

function checkText(name: string, value: unknown, max: number, required: boolean): string {
  if (value === undefined && !required) return ''
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > max) {
    throw new Error(`${name} must be ${required ? 'non-empty text' : 'text'} of at most ${max} characters.`)
  }
  return value.trim()
}

const isRatingName = (name: string): name is RatingName => Object.hasOwn(RATINGS, name)

// Checks one outcome report. `tool` is the tool reporting it; an outcome with an exit tool comes only from that tool.
export function parseReport(input: unknown, agent: string | undefined, tool: ReportTool = 'factory_report_outcome'): Report {
  const { issue, phase, outcome, reason, summary, artifact, ratings } = isRecord(input) ? input : {}
  if (!isIssueID(issue)) throw new Error(`${tool} needs a Beads issue ID.`)
  if (!isOpenPhase(phase)) throw new Error(`Unknown Factory phase: ${phase}. Open phases: ${OPEN_PHASES.join(', ')}.`)
  if (agent === 'factory-triage' && phase !== 'triage') throw new Error('The triage station reports only triage outcomes.')
  const runPhase = typeof agent === 'string' ? /^factory-run-(triage|planning|building|review)$/.exec(agent)?.[1] : undefined
  if (runPhase && phase !== runPhase) throw new Error(`The ${runPhase} phase session reports only ${runPhase} outcomes.`)
  const transition = typeof outcome === 'string' && Object.hasOwn(BOARD[phase].outcomes, outcome) ? BOARD[phase].outcomes[outcome] : undefined
  if (!transition || typeof outcome !== 'string') throw new Error(`Outcome ${outcome} is not allowed from ${phase}. Allowed: ${phaseOutcomes(phase).join(', ')}.`)
  if (transition.exit && transition.exit !== tool) throw new Error(`${phase} → ${outcome} is reported only by ${transition.exit}.`)
  const text = { reason: checkText('reason', reason, 1000, true), summary: checkText('summary', summary, 8000, false) }
  if (artifact !== undefined && (typeof artifact !== 'string' || artifact.length > 240 || !artifactPattern.test(artifact))) {
    throw new Error(`${tool} artifact must be one repo-relative Markdown path.`)
  }
  const labels: Rating[] = []
  if (ratings !== undefined) {
    if (phase !== 'triage' || !isRecord(ratings)) throw new Error('Ratings are reported only from triage, as { severity, effort, impact }.')
    for (const [name, value] of Object.entries(ratings)) {
      if (!isRatingName(name) || typeof value !== 'string' || !RATINGS[name].includes(value)) throw new Error(`Invalid ${name} rating: ${value}.`)
      labels.push({ name, value })
    }
  }
  return { issue, phase, outcome, ...text, artifact, ratings: labels, ...transition, source: tool }
}

/** Answers an approval prompt: 'approved' or 'pending'; throws when the person refuses. */
export type Approver = (report: Report) => Promise<'approved' | 'pending'>

/** The ship step for single issues, loaded only when one moves: tests pass fakes for `gh` and `git`. */
export type ShipOptions = import('./single.ts').SingleDeps

export interface MoveOptions {
  /** Parent checkout for policy; receipts and test commands belong to the run checkout. */
  projectDirectory?: string
  ship?: ShipOptions | undefined
  approve?: Approver | undefined
  beads?: Partial<BeadsClient> | undefined
  now?: Clock | undefined
  appendEvent?: AppendEvent | undefined
  actor?: Actor
  extra?: Record<string, unknown>
}

function actorFields(actor: Actor) {
  return { session: actor.session ?? 'cli', agent: actor.agent ?? 'command' }
}

// Moves an issue for a checked report: phase check, approval, ratings, label move, close on done, event.
// `approve(report)` returns 'approved' or 'pending', or throws when the person refuses. Without it, approval
// outcomes wait as pending approvals that a person decides with `factory approve`.
export async function moveIssue(directory: string, input: Report, options: MoveOptions = {}): Promise<string> {
  const { approve, actor = {}, extra = {} } = options
  let report = input
  const now = options.now ?? (() => new Date())
  const appendEvent = options.appendEvent ?? appendFactoryEvent
  const beads: BeadsClient = { ...tracker, ...options.beads }
  const issue = await beads.show(directory, report.issue)
  if (issue?.id !== report.issue) throw new Error('Beads returned an invalid issue.')
  const current = currentPhase(issue.labels)
  if (!current || current.phase !== report.phase) {
    throw new Error(`${report.issue} is in phase ${current?.phase ?? 'none'}, not ${report.phase}. Report an outcome for its current phase; nothing changed.`)
  }
  if (issue.issue_type === 'bug' && report.phase === 'building' && report.outcome === 'review') {
    const project = options.projectDirectory ?? directory
    const policy = readFactoryConfig(project, { requireTest: false })
    const mode = policy.qualification
    if (mode !== 'off') {
      const { qualifyBugProof } = await import('./stations.ts')
      const config = project === directory ? policy : readFactoryConfig(directory, { requireTest: false })
      const verdict = qualifyBugProof(directory, report.issue, config)
      const blocked = mode === 'enforce' && verdict !== 'qualified'
      const refusal = `Bug proof ${verdict === 'needsRework' ? 'still fails' : 'is missing, stale or inconclusive'}. Check the repro and rerun factory-fix on this candidate before requesting review.`
      // Keep the attempted phase and outcome nested: the runner treats a matching top-level phase as a report.
      appendEvent(directory, {
        at: now().toISOString(), issue: report.issue, ...actorFields(actor),
        station: 'qualification', mode, verdict, blocked, ...(blocked ? { reason: refusal } : {}),
        explanation: {
          rule: 'qualification', mode, phase: 'building', outcome: 'review',
          decision: mode === 'shadow' ? 'advisory' : blocked ? 'blocked' : 'passed',
          // These state-relative slots may be missing or replaced by later attempts. The verdict above is historical.
          evidence: { kind: 'bug-proof-receipts', repro: `receipts/${report.issue}.repro.json`, fix: `receipts/${report.issue}.fix.json` },
        },
      })
      if (blocked) throw new Error(refusal)
    }
  }
  if (report.approve && !actor.approvedBy) {
    // A single issue that ships: the plan the person approves says that approving covers shipping it.
    if (report.phase === 'planning' && report.to === 'building') {
      const note = await (await import('./single.ts')).singlePlanNote(directory, issue, options.ship)
      if (note) report = { ...report, reason: `${report.reason} ${note}` }
    }
    const recordNotGranted = () => {
      try {
        appendEvent(directory, {
          at: now().toISOString(), issue: report.issue, ...actorFields(actor), station: 'approval',
          reason: 'The approval prompt did not grant this move.',
          explanation: {
            rule: 'approval-required', phase: report.phase, outcome: report.outcome, decision: 'not-granted',
            evidence: { kind: 'approval-prompt', resource: `${report.phase}:${report.outcome}` },
          },
        })
      } catch {
        // Keep the original prompt failure if history is unavailable. No move or approval was made.
      }
    }
    let answer: Awaited<ReturnType<Approver>>
    try {
      answer = approve ? await approve(report) : 'pending'
    } catch (error) {
      recordNotGranted()
      throw error
    }
    if (answer === 'pending') {
      // A person decides this move; tell them when intake flagged the issue text.
      const flags = (issue.labels ?? []).includes(INJECTION_LABEL) ? issueInjectionFlags(issue) : []
      const shown = (issue.labels ?? []).includes(INJECTION_LABEL)
        ? { ...report, reason: `INJECTION SUSPECT${flags.length ? ` (${flags.join(', ')})` : ''}: read the issue text and intake packet before approving. ${report.reason}` }
        : report
      const id = requestApproval(directory, { report: shown, actor, extra, now })
      appendEvent(directory, {
        at: now().toISOString(), issue: report.issue, ...actorFields(actor), source: report.source,
        phase: report.phase, outcome: report.outcome, to: report.to, reason: report.reason, approval: id, status: 'pending',
        explanation: {
          rule: 'approval-required', phase: report.phase, outcome: report.outcome, decision: 'pending',
          evidence: { kind: 'approval', id },
        },
      })
      return `${report.issue} stays in ${report.phase}: ${report.phase} → ${report.outcome} waits for a person's approval (${id}). Approve it with \`factory approve ${id}\`.`
    }
    if (answer !== 'approved') {
      recordNotGranted()
      throw new Error(`Approval for ${report.phase}:${report.outcome} was not given.`)
    }
  }
  const labels = issue.labels ?? []
  for (const { name, value } of report.ratings) {
    for (const label of labels.filter((label) => label.startsWith(`${name}:`) && label !== `${name}:${value}`)) await beads.removeLabel(directory, report.issue, label)
    if (!labels.includes(`${name}:${value}`)) await beads.addLabel(directory, report.issue, `${name}:${value}`)
  }
  // A single issue that ships lands first: guards, base merge, push, pull request. A hold throws and leaves it in review.
  let shipped: { text: string } | undefined
  if (report.phase === 'review' && report.outcome === 'approve') {
    const { landIfSingle } = await import('./single.ts')
    const landed = await landIfSingle(directory, issue, actor.approvedBy ?? 'person', options.ship)
    if (landed?.kind === 'shipped') shipped = { text: landed.text }
  }
  await beads.addLabel(directory, report.issue, `factory:${report.to}`)
  await beads.removeLabel(directory, report.issue, current.label)
  // The pull request closes a shipped issue when it merges.
  if (report.to === 'done' && !shipped) await beads.close(directory, report.issue, report.reason)
  appendEvent(directory, {
    at: now().toISOString(),
    issue: report.issue, ...actorFields(actor), source: report.source,
    phase: report.phase, outcome: report.outcome, to: report.to, reason: report.reason,
    ...(report.artifact ? { artifact: report.artifact } : {}),
    ...(report.ratings.length ? { ratings: Object.fromEntries(report.ratings.map(({ name, value }) => [name, value])) } : {}),
    ...(report.summary ? { summary: report.summary } : {}),
    ...(actor.approvedBy ? { approvedBy: actor.approvedBy } : {}),
    ...extra,
    // Auto's merge queue uses the same verdict parser for send-backs. Match the actor pair excluded by reviewerRejection.
    ...(report.source === 'factory_record_review_verdict' && report.phase === 'review' && report.outcome === 'request-changes'
      && !(actor.agent === 'factory-auto' && actor.session === 'auto')
      ? {
          explanation: { rule: 'review-rework', phase: 'review', outcome: 'request-changes', decision: 'rework', evidence: { kind: 'event-field', field: 'blocking' } },
        }
      : {}),
  })
  if (report.phase === 'planning' && report.to === 'building') {
    try {
      await (await import('./single.ts')).prepareSingle(directory, issue, options.ship)
    } catch {
      // The runner creates the worktree again before the first build, and says why if it cannot.
    }
  }
  return `Factory moved ${report.issue} from ${report.phase} to ${report.to} (${report.outcome}: ${report.label}). ${report.reason}${shipped ? ` ${shipped.text}` : ''}`
}

export const PLAN_SECTIONS = ['Goal', 'Scope', 'Steps', 'Proving test', 'Risks', 'Assumptions', 'Open questions']
const planPattern = /^\.factory\/plans\/[a-zA-Z0-9][a-zA-Z0-9_.-]*\.md$/

export type ReadText = (path: string) => string

// The plan file must exist under .factory/plans/ and carry every section the factory-plan skill names.
export function checkPlan(directory: string, plan: unknown, read: ReadText = (path) => readFileSync(path, 'utf8')): void {
  if (typeof plan !== 'string' || !planPattern.test(plan) || plan.includes('..')) throw new Error('submit_plan needs the plan path, .factory/plans/<issue>.md.')
  let text: string
  try {
    text = read(join(directory, plan))
  } catch {
    throw new Error(`Plan ${plan} does not exist. Write it before submitting.`)
  }
  const headings = new Set([...text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((match) => (match[1] ?? '').replace(/[*_`:]/g, '').trim().toLowerCase()))
  const missing = PLAN_SECTIONS.filter((section) => !headings.has(section.toLowerCase()))
  if (missing.length) throw new Error(`Plan ${plan} is missing sections: ${missing.join(', ')}. Add them as headings and submit again.`)
}

function listOf(name: string, value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 50 || value.some((item) => typeof item !== 'string' || !item.trim() || item.length > 1000)) {
    throw new Error(`${name} must be a list of at most 50 findings, each at most 1000 characters.`)
  }
  return (value as string[]).map((item) => item.trim())
}

export interface Verdict {
  report: Report
  extra: { blocking: string[]; followUps: string[] }
}

// A review verdict: approve only with no blocking findings; request changes only with at least one.
export function parseVerdict(input: unknown): Verdict {
  const { issue, verdict, reason, blocking, followUps, summary } = isRecord(input) ? input : {}
  if (verdict !== 'approve' && verdict !== 'request-changes') throw new Error('verdict must be approve or request-changes.')
  const lists = { blocking: listOf('blocking', blocking), followUps: listOf('followUps', followUps) }
  if (verdict === 'approve' && lists.blocking.length) throw new Error('A review with blocking findings cannot approve. Use request-changes.')
  if (verdict === 'request-changes' && !lists.blocking.length) {
    throw new Error('request-changes needs at least one blocking finding. Record non-blocking findings as followUps and approve.')
  }
  const report = parseReport({ issue, phase: 'review', outcome: verdict, reason, summary }, undefined, 'factory_record_review_verdict')
  return { report, extra: lists }
}

export interface DecideOptions extends Omit<MoveOptions, 'actor' | 'extra'> {
  by?: string
  note?: string | undefined
  /** Audit fields: where the decision came from, what credential proved it (never a secret), and the client address. */
  channel?: ApprovalChannel
  credential?: string
  remote?: string
}

// A person's decision on a pending approval. Approving re-checks the phase and applies the recorded move.
export async function decideApproval(directory: string, id: string, decision: unknown, { by = 'person', note, channel, credential, remote, ...options }: DecideOptions = {}): Promise<string> {
  const item = pendingApprovals(directory).find((entry) => entry.id === id)
  if (!item) throw new Error(`No pending approval ${id}.`)
  const { report } = item
  const appendEvent = options.appendEvent ?? appendFactoryEvent
  const at = () => (options.now ?? (() => new Date()))().toISOString()
  const audit = { ...(channel ? { channel } : {}), ...(credential ? { credential } : {}), ...(remote ? { remote } : {}) }
  if (decision === 'reject') {
    settleApproval(directory, id, 'rejected', { by, note, channel })
    appendEvent(directory, {
      at: at(), issue: report.issue, session: item.actor?.session ?? 'cli', agent: by, source: 'approval',
      phase: report.phase, outcome: report.outcome, approval: id, status: 'rejected', ...audit, ...(note ? { reason: note } : {}),
      explanation: {
        rule: 'approval-required', phase: report.phase, outcome: report.outcome, decision: 'rejected',
        evidence: { kind: 'approval', id },
      },
    })
    return `Rejected ${report.phase} → ${report.outcome} for ${report.issue}; it stays in ${report.phase}.`
  }
  if (decision !== 'approve') throw new Error('Decide with approve or reject.')
  try {
    const message = await moveIssue(directory, report, { ...options, appendEvent, actor: { ...item.actor, approvedBy: by }, extra: { ...item.extra, approval: id, ...audit } })
    settleApproval(directory, id, 'approved', { by, note, channel })
    return message
  } catch (error) {
    settleApproval(directory, id, 'failed', { by, note: errorMessage(error), channel })
    try {
      appendEvent(directory, {
        at: at(), issue: report.issue, session: item.actor?.session ?? 'cli', agent: by, station: 'approval',
        approval: id, status: 'failed', ...audit, reason: `Could not complete approval ${id}.`,
        explanation: {
          rule: 'approval-required', phase: report.phase, outcome: report.outcome, decision: 'apply-failed',
          evidence: { kind: 'approval', id },
        },
      })
    } catch {
      // The failed approval already holds the error; an unavailable history must not replace it.
    }
    throw error
  }
}
