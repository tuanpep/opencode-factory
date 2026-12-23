import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { approverDir, approverFiles } from './approver.ts'
import { readJsonLines } from './json.ts'
import { factoryStatePath, recordStateWrite, stateFileHash, WRITES_LEDGER } from './state.ts'

/*
 * Detects a phase agent that wrote Factory's state files directly, to approve itself or forge evidence.
 *
 * Before a run, `snapshotFactoryState` records the hash of approvals.json and every receipt, and the length and hash
 * of the two logs (events.jsonl, runs.jsonl). After the run, `findTampering` compares:
 *
 *  - Logs may only grow: the file must be at least as long and its old prefix must hash the same.
 *  - approvals.json and receipts may change only through Factory's writers. Each writer (approvals.ts, the repro and
 *    fix stations) appends the file name and the hash it left to a write ledger (writes.jsonl). The agent's honest
 *    `factory report` call runs in another process, so the ledger is a file. A file is fine when it still has its
 *    snapshot hash, or when its hash is the last one the ledger recorded for it. Anything else is a direct edit.
 *    The ledger is global, so a person approving, or another run, during this run is not mistaken for tampering.
 *
 * The approver directory (src/core/approver.ts) is hashed by name and content too. Any change is tampering.
 *
 * Limit: the ledger is a plain file under .git/factory. An agent that writes it too can hide an edit. This catches
 * a direct edit; the sandbox (of-cht) is what stops a determined one.
 */

const LOGS = ['events.jsonl', 'runs.jsonl']

export interface StateSnapshot {
  /** approvals.json and receipts: the file's hash, or absent for a file that did not exist. */
  files: Record<string, string>
  /** approvals.json bytes, to restore it. Absent when there was none. */
  approvals?: Buffer
  logs: Record<string, { size: number; sha: string }>
  /** The approver directory's file names and hashes (never contents). Any change during a run is tampering. */
  approver?: Record<string, string>
}

function receiptNames(directory: string): string[] {
  try {
    return readdirSync(factoryStatePath(directory, 'receipts')).filter((name) => !name.includes('.tmp')).map((name) => `receipts/${name}`)
  } catch {
    return []
  }
}

function readBytes(path: string): Buffer | undefined {
  try {
    return readFileSync(path)
  } catch {
    return undefined
  }
}

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

export function snapshotFactoryState(directory: string, env: NodeJS.ProcessEnv = process.env): StateSnapshot {
  const files: Record<string, string> = {}
  for (const name of ['approvals.json', ...receiptNames(directory)]) files[name] = stateFileHash(factoryStatePath(directory, name))
  const logs: StateSnapshot['logs'] = {}
  for (const name of LOGS) {
    const bytes = readBytes(factoryStatePath(directory, name))
    logs[name] = { size: bytes?.length ?? 0, sha: sha(bytes ?? Buffer.alloc(0)) }
  }
  const approvals = readBytes(factoryStatePath(directory, 'approvals.json'))
  return { files, ...(approvals ? { approvals } : {}), logs, approver: approverFiles(approverDir(env)) }
}

export function lastLedgerHashes(directory: string): Map<string, string> {
  const last = new Map<string, string>()
  for (const entry of readJsonLines<{ name?: string; sha?: string }>(factoryStatePath(directory, WRITES_LEDGER))) {
    if (typeof entry.name === 'string' && typeof entry.sha === 'string') last.set(entry.name, entry.sha)
  }
  return last
}

function compare(directory: string, before: StateSnapshot, env: NodeJS.ProcessEnv): string[] {
  const problems: string[] = []
  const ledger = lastLedgerHashes(directory)
  for (const name of new Set([...Object.keys(before.files), 'approvals.json', ...receiptNames(directory)])) {
    const now = stateFileHash(factoryStatePath(directory, name))
    const old = before.files[name] ?? 'missing'
    if (now === old || now === ledger.get(name)) continue
    problems.push(name)
  }
  for (const name of LOGS) {
    const old = before.logs[name] as { size: number; sha: string }
    const bytes = readBytes(factoryStatePath(directory, name)) ?? Buffer.alloc(0)
    if (bytes.length < old.size || sha(bytes.subarray(0, old.size)) !== old.sha) problems.push(name)
  }
  if (before.approver) {
    // No ledger exemption: Factory never writes the approver directory during a run.
    const now = approverFiles(approverDir(env))
    for (const name of new Set([...Object.keys(before.approver), ...Object.keys(now)])) {
      if (before.approver[name] !== now[name]) problems.push(`approver/${name}`)
    }
  }
  return problems
}

/**
 * The state files that changed other than through Factory's writers, or an empty list. A write and its ledger line are
 * two steps, so a mismatch is read again briefly before it counts.
 */
export async function findTampering(directory: string, before: StateSnapshot, { retries = 3, waitMs = 50, env = process.env }: { retries?: number; waitMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<string[]> {
  let problems = compare(directory, before, env)
  for (let attempt = 0; problems.length > 0 && attempt < retries; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    problems = compare(directory, before, env)
  }
  return problems
}

/** Puts approvals.json back as the snapshot had it (or removes what the agent created). */
export function restoreApprovals(directory: string, before: StateSnapshot): void {
  const path = factoryStatePath(directory, 'approvals.json')
  mkdirSync(dirname(path), { recursive: true })
  if (before.approvals) writeFileSync(path, before.approvals)
  else if (existsSync(path)) writeFileSync(path, '[]\n')
  recordStateWrite(directory, 'approvals.json')
}
