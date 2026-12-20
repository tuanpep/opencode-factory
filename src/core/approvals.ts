import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { writeJsonAtomic } from './json.ts'
import { factoryStatePath, recordStateWrite } from './state.ts'
import type { Actor, Approval, ApprovalChannel, ApprovalStatus, Clock, Report } from './types.ts'

// Approvals a person still has to decide. Each holds the checked report, so approving applies exactly that move.
function approvalsPath(directory: string): string {
  return factoryStatePath(directory, 'approvals.json')
}

export function readApprovals(directory: string): Approval[] {
  const path = approvalsPath(directory)
  if (!existsSync(path)) return []
  let list: unknown
  try {
    list = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error(`${path} is not valid JSON; fix or remove it.`)
  }
  return Array.isArray(list) ? (list as Approval[]) : []
}

function writeApprovals(directory: string, list: Approval[]): void {
  writeJsonAtomic(approvalsPath(directory), list)
  recordStateWrite(directory, 'approvals.json')
}

export function pendingApprovals(directory: string): Approval[] {
  return readApprovals(directory).filter((approval) => approval.status === 'pending')
}

export interface ApprovalRequest {
  report: Report
  actor?: Actor
  extra?: Record<string, unknown>
  now?: Clock
}

// Records one pending approval; asking again for the same move returns the existing one.
export function requestApproval(directory: string, { report, actor = {}, extra = {}, now = () => new Date() }: ApprovalRequest): string {
  const list = readApprovals(directory)
  const existing = list.find(
    (item) => item.status === 'pending' && item.report.issue === report.issue && item.report.phase === report.phase && item.report.outcome === report.outcome,
  )
  if (existing) return existing.id
  const id = `${report.issue}.${report.outcome}.${randomBytes(3).toString('hex')}`
  list.push({ id, status: 'pending', requestedAt: now().toISOString(), actor, extra, report })
  writeApprovals(directory, list)
  return id
}

export interface Settlement {
  by?: string | undefined
  note?: string | undefined
  channel?: ApprovalChannel | undefined
  now?: Clock
}

const SETTLED: ApprovalStatus[] = ['approved', 'rejected', 'failed']

// Marks a pending approval decided. Returns the record; the caller applies the move for an approval.
export function settleApproval(directory: string, id: string, status: ApprovalStatus, { by, note, channel, now = () => new Date() }: Settlement = {}): Approval {
  if (!SETTLED.includes(status)) throw new Error(`Unknown approval status: ${status}`)
  const list = readApprovals(directory)
  const item = list.find((entry) => entry.id === id)
  if (!item) throw new Error(`No approval ${id}.`)
  if (item.status !== 'pending' && status !== 'failed') throw new Error(`Approval ${id} is already ${item.status}.`)
  Object.assign(item, { status, decidedAt: now().toISOString(), ...(by ? { decidedBy: by } : {}), ...(channel ? { channel } : {}), ...(note ? { note } : {}) })
  writeApprovals(directory, list)
  return item
}
