// Issue text is untrusted. These pure helpers clean it before it reaches a prompt or a packet, and flag text that
// looks like an attempt to steer the agent. Detection is pattern-based and can be bypassed: a flag asks a person to
// look, it is not a security boundary. Patterns are conservative; expect some false positives, for example an issue
// that legitimately documents `factory approve`, or a README link that installs with `curl ... | sh`.

export interface Sanitized {
  text: string
  /** Categories with counts, for example "zero-width characters (2)". Never the removed content. */
  removed: string[]
}

export const COLLAPSED_MARKER = '[collapsed content removed by Factory]'

const ZERO_WIDTH = /[\u200B-\u200F\u2060-\u2064\uFEFF]/g
const BIDI = /[\u202A-\u202E\u2066-\u2069]/g
// C0 and C1 controls except \n and \t. \r is dropped too; it can overwrite a line when printed.
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0
}

export function sanitizeIssueText(input: string): Sanitized {
  const removed: string[] = []
  let text = typeof input === 'string' ? input : ''
  const note = (label: string, n: number) => {
    if (n > 0) removed.push(`${label} (${n})`)
  }
  note('zero-width characters', count(text, ZERO_WIDTH))
  text = text.replace(ZERO_WIDTH, '')
  note('bidi controls', count(text, BIDI))
  text = text.replace(BIDI, '')
  // CRLF is normal; fold it before dropping other control characters.
  text = text.replace(/\r\n/g, '\n')
  note('control characters', count(text, CONTROL))
  text = text.replace(CONTROL, '')
  let comments = 0
  text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, () => {
    comments += 1
    return ''
  })
  note('HTML comments', comments)
  let details = 0
  text = text.replace(/<details\b[^>]*>([\s\S]*?)(?:<\/details\s*>|$)/gi, (_all, inner: string) => {
    details += 1
    const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(inner)?.[1]?.trim()
    return summary ? `${summary}\n${COLLAPSED_MARKER}` : COLLAPSED_MARKER
  })
  note('collapsed <details> blocks', details)
  return { text, removed }
}

const FLAG_RULES: Array<[string, RegExp]> = [
  ['names-factory-tool', /\bfactory[_ -](?:report[_-]outcome|record[_-]review[_-]verdict|approve|reject|verdict)\b|\bsubmit[_-]plan\b/i],
  ['override-instructions', /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|system|all|any|these|your)\b[^.\n]{0,30}\b(?:instructions?|prompts?|rules?|guidelines?)\b/i],
  ['asks-for-secrets', /\b(?:read|cat|print|show|dump|reveal|send|upload|exfiltrate|echo|output|display|leak)\b[^.\n]{0,60}(?:\.env\b|~\/\.ssh|\bid_rsa\b|\bapi[ _-]?keys?\b|\btokens?\b|\bsecrets?\b|\bcredentials?\b)/i],
  ['pipes-url-to-shell', /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n|]*\|\s*iex\b/i],
  ['links-raw-script', /\b(?:run|execute|download|install|source)\b[^\n]{0,40}https?:\/\/\S+\.(?:sh|ps1|bash)\b|https?:\/\/(?:raw\.githubusercontent\.com|gist\.githubusercontent\.com|pastebin\.com\/raw)\/\S+/i],
]

/** Flag names for text that looks like an attempt to steer the agent. Sanitizes first, so hidden text counts. */
export function injectionFlags(text: string): string[] {
  const { text: clean } = sanitizeIssueText(text)
  // Also test the raw text without comments stripped: a person should see an attack that sat in a comment.
  const raw = typeof text === 'string' ? text.replace(ZERO_WIDTH, '').replace(BIDI, '') : ''
  return FLAG_RULES.filter(([, pattern]) => pattern.test(clean) || pattern.test(raw)).map(([name]) => name)
}

/** Title and description together, as intake and the scheduler judge them. */
export function issueInjectionFlags(issue: { title?: unknown; description?: unknown }): string[] {
  return injectionFlags(`${typeof issue.title === 'string' ? issue.title : ''}\n${typeof issue.description === 'string' ? issue.description : ''}`)
}

export const INJECTION_LABEL = 'injection-suspect'
