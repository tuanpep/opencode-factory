const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char])
const number = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 8 })
const measured = ({ value, observed, expected }) => `${value === null ? '—' : number.format(value)} (${observed}/${expected})`
const cells = (values, tag = 'td') => values.map((value) => `<${tag}${tag === 'th' ? ' scope="col"' : ''}>${escape(value)}</${tag}>`).join('')
const table = (heading, headers, rows) => `<div class="scroll" role="region" aria-label="${escape(heading)}" tabindex="0"><table>
<caption>${escape(heading)}</caption><thead><tr>${cells(headers, 'th')}</tr></thead>
<tbody>${rows.map((row) => `<tr>${cells(row)}</tr>`).join('\n')}</tbody></table></div>`

function renderCohort(runs) {
  const { suiteId, protocol, cohort, primary, fixtureFingerprint } = runs[0]
  return `<article><h3>${escape(suiteId)}</h3>
<p>Protocol: ${escape(protocol)} · Primary: ${escape(primary)} · ${runs.length} saved run(s)</p>
<p class="ids">Cohort: ${escape(cohort)}<br>Fixtures: ${escape(fixtureFingerprint)}</p>
${table('Chronological scores by run and reviewer', [
    'Recorded (UTC)', 'Run', 'Reviewer', 'Version', 'Model', 'Reviewed / expected', 'Missing', 'Unavailable',
    'Caught / reviewed / all labels', 'Unique blockers vs primary', 'Paired / all defect cases',
    'False blocker findings', 'False clean blocks / reviewed / all clean', 'Unresolved findings',
    'Median elapsed s (coverage)', 'Reviewer min total (coverage)', 'USD total (coverage)',
  ], runs.flatMap(({ recordedAt, runId, scores }) => scores.map((s) => [
    recordedAt, runId, s.id, s.version, s.model, `${s.reviewed}/${s.expected}`, s.missing, s.unavailable,
    `${s.catches}/${s.reviewedDefectLabels}/${s.defectLabels}`, s.pairedDefectCases ? s.uniqueBlockers : '—',
    s.id === primary ? '—' : `${s.pairedDefectCases}/${s.defectCases}`, s.falseBlockers,
    `${s.falseCleanBlocks}/${s.reviewedCleanCases}/${s.cleanCases}`, s.unresolved,
    measured(s.elapsedSeconds), measured(s.reviewerMinutes), measured(s.costUsd),
  ])))}
${runs.map(({ runId, scores }) => `<details><summary>Case coverage and adjudication: ${escape(runId)}</summary>
${table('Private case detail', ['Reviewer', 'Fixture', 'Kind', 'Status', 'Reason', 'Verdict', 'Caught IDs', 'Labels not confirmed',
    'Unique blocker IDs', 'False findings (blocker)', 'False clean block', 'Unresolved findings'], scores.flatMap((s) => s.cases.map((c) => [
    s.id, c.fixture, c.kind, c.status, c.reason ?? '—', c.verdict ?? '—', c.caught.join(', ') || '—', c.notCaught.join(', ') || '—',
    c.uniqueBlockers === null ? '—' : c.uniqueBlockers.join(', ') || 'None', c.falseBlockers, c.falseCleanBlock ? 'Yes' : 'No', c.unresolved,
  ])))}</details>`).join('\n')}
</article>`
}

export function renderDashboard(scores) {
  const groups = { sample: new Map(), real: new Map() }
  const ids = new Set()
  for (const run of scores) {
    if (ids.has(run.runId)) throw new Error(`duplicate run ID: ${run.runId}`)
    ids.add(run.runId)
    const groupsForSource = groups[run.source]
    const cohort = groupsForSource.get(run.cohort) ?? []
    cohort.push(run)
    groupsForSource.set(run.cohort, cohort)
  }
  function section(source, heading) {
    const cohorts = [...groups[source].entries()].sort(([a], [b]) => a.localeCompare(b))
    return `<section><h2>${heading}</h2>${cohorts.length ? cohorts.map(([, runs]) => renderCohort(runs.sort((a, b) =>
      a.recordedAt.localeCompare(b.recordedAt) || a.runId.localeCompare(b.runId)))).join('\n') : '<p>No saved runs supplied.</p>'}</section>`
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Offline reviewer benchmark</title><style>
body{font:1rem/1.5 system-ui,sans-serif;color:#172135;background:#fff;margin:1.5rem auto;padding:0 1rem;max-width:100rem}article{border-top:1px solid #c5cad3;margin:1rem 0 2rem}p{max-width:90ch}.ids{font-family:monospace;overflow-wrap:anywhere}.scroll{overflow:auto;margin:1rem 0}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}caption{text-align:left;font-weight:bold;margin-bottom:.25rem}th,td{text-align:left;vertical-align:top;padding:.4rem .55rem;border-bottom:1px solid #c5cad3;overflow-wrap:anywhere}th{background:#e9edf4;min-width:5rem}summary{cursor:pointer;margin:.6rem 0}h3{overflow-wrap:anywhere}
</style></head><body><main><h1>Offline reviewer benchmark</h1>
<p>Private report. Within each cohort, runs share the fixture content and labels, protocol, primary, and reviewer versions/models. Compare within a cohort only, and check matching case coverage before drawing conclusions. There is no pooled ranking.</p>
<p>Counts come from human adjudication, not reviewer verdict alone. Unique blockers count only paired defect cases with no unresolved findings in either review. A clean control counts as falsely blocked only when all its blocker findings are adjudicated false. Measurements summarize observed values only; parentheses show coverage across all planned cases. A dash means not available or not applicable.</p>
${section('real', 'Real runs (operator-supplied)')}
${section('sample', 'Sample runs (synthetic, not performance evidence)')}
</main></body></html>\n`
}
