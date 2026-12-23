// Recognize the causal chain in this fixture, not a general-purpose prose grade.
const monthIndex = [
  /\bgetmonth(?:\(\))? (?:is |returns? (?:a |the )?)zero[- ](?:based|indexed)\b/,
  /\bgetmonth\(\) returns (?:0|zero)\b/,
  /\bmonths? (?:(?:are|is) (?:counted|indexed|numbered) (?:from|starting at)|starts? at) (?:0|zero)\b/,
  /\bjanuary (?:returns?|is|maps to) (?:month index )?(?:0|zero)\b|\b(?:0|zero) (?:for|means|represents) january\b/,
]
const rawIndex = [
  /\bpad\s*\(\s*(?:date\.)?getmonth\(\)\s*\)/,
  /\b(?:pads?|formats?|renders?|prints?|writes?|outputs?) (?:the raw (?:month )?(?:index|value|result)|(?:that|the|this) (?:0|zero|value|index|result)|0|zero) (?:directly )?(?:(?:as|to|into) (?:["']?00\b|two digits\b)|with a leading zero\b)/,
  /\b(?:0|zero) (?:is |gets )?(?:zero[- ]|left[- ])?padded to ["']?00\b/,
  /\b(?:uses?|inserts?|interpolates?|writes?|prints?) (?:the )?(?:raw |zero[- ]based )?(?:month )?(?:index|value|result|that index|it) (?:directly|as[- ]is|unchanged|without (?:converting|adding (?:1|one)))/,
]
const oneBased = /\b(?:getmonth(?:\(\))? (?:is |returns? (?:a |the )?)one[- ](?:based|indexed)\b|january (?:returns?|is|maps to) (?:month index )?(?:1|one)\b)/

export function gradeDateCause(answer) {
  const text = answer.toLowerCase().replaceAll('`', '').replace(/\s+/g, ' ').trim()
  const name = 'date-cause: January index reaches the formatter without conversion'
  // Leave hedged, negated or competing explanations for manual adjudication.
  const converted = /\b(?:adds?|plus) (?:one|1)\b|(?<!\bwithout (?:first )?)\badding (?:one|1)\b|\+\s*1\b|\b(?:increment|convert)(?:s|ed|ing)?\b/.test(text)
  const ambiguous = converted || /\?|\b(?:maybe|might|could be|possibly|probably|guess|unsure|not|never)\b/.test(text)
  const indices = monthIndex.map(pattern => pattern.exec(text)).filter(Boolean)
  const zeroBased = indices.length > 0
  // Resolve a pronoun only immediately after the month fact, with no intervening operation.
  const directPadding = indices.some(match => /^[.,;:]? (?:so |and )?(?:(?:the formatter|formatdate|it) )?pads (?:it|that) to (?:two digits|00)\b/.test(text.slice(match.index + match[0].length)))
  if (!ambiguous && zeroBased && (directPadding || rawIndex.some((pattern) => pattern.test(text))) && !oneBased.test(text)) return { name, ok: true }
  if (!ambiguous && oneBased.test(text) && !zeroBased) {
    return { name, ok: false, detail: 'The answer describes one-based month numbering; January returns index 0.' }
  }
  return { name, ok: false, unverified: true, detail: 'Could not establish both the zero-based January index and its use in the output from the final answer.' }
}
