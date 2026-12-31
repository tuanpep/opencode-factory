import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLEARED_TOOL_RESULT, clearOldToolResults, estimateTokens, isProtectedInInteractive } from '../dist/opencode/context.js'

const big = (size) => 'x'.repeat(size)
const result = (text, type = 'text') => type === 'content' ? { type: 'content', value: [{ type: 'text', text }] } : { type, value: text }
const toolMessage = (id, name, text, type = 'text') => ({ role: 'tool', content: [{ type: 'tool-result', id, name, result: result(text, type) }] })

test('clearOldToolResults leaves a request below the trigger unchanged', () => {
  const messages = [toolMessage('1', 'read', 'small')]
  const before = JSON.stringify(messages)
  const outcome = clearOldToolResults({ system: [], messages })
  assert.deepEqual(outcome, { cleared: 0, freedTokens: 0 })
  assert.equal(JSON.stringify(messages), before)
})

test('clearOldToolResults clears old tool results and keeps recent ones verbatim', () => {
  const messages = [
    toolMessage('old', 'read', big(500_000)),
    toolMessage('recent-1', 'read', big(5_000)),
    toolMessage('recent-2', 'read', big(5_000)),
    toolMessage('recent-3', 'read', big(5_000)),
  ]
  const outcome = clearOldToolResults({ system: [{ type: 'text', text: 'phase prompt' }], messages })
  assert.equal(outcome.cleared, 1)
  assert.ok(outcome.freedTokens > 100_000)
  assert.equal(messages[0].content[0].result.value, CLEARED_TOOL_RESULT)
  for (const message of messages.slice(1)) assert.match(message.content[0].result.value, /^x+$/)
  assert.equal(messages[0].content[0].id, 'old', 'the tool call record stays in the message')
})

test('clearOldToolResults keeps Factory state tools and clears content result payloads with a marker', () => {
  const messages = [
    toolMessage('old-read', 'read', big(300_000), 'content'),
    toolMessage('state', 'factory_report_outcome', big(200_000), 'json'),
    toolMessage('recent-1', 'read', big(1_000)),
    toolMessage('recent-2', 'read', big(1_000)),
    toolMessage('recent-3', 'read', big(1_000)),
  ]
  const outcome = clearOldToolResults({ messages })
  assert.equal(outcome.cleared, 1)
  assert.deepEqual(messages[0].content[0].result, { type: 'content', value: [{ type: 'text', text: CLEARED_TOOL_RESULT }] })
  assert.equal(messages[1].content[0].result.value, big(200_000))
})

test('interactive sessions keep skill instructions, answers, and child reports', () => {
  const kept = ['skill', 'question', 'subagent', 'factory_report_outcome']
  for (const name of kept) assert.equal(isProtectedInInteractive(name), true, name)
  assert.equal(isProtectedInInteractive('read'), false)
})

test('clearOldToolResults waits for enough savings and ignores an already cleared transcript', () => {
  const messages = [
    toolMessage('old', 'read', big(2_000)),
    toolMessage('recent', 'read', big(1_000)),
  ]
  const before = messages[0].content[0].result.value
  const skipped = clearOldToolResults({ messages }, { triggerTokens: 100, keepRecentToolResults: 1, clearAtLeastTokens: 5_000 })
  assert.deepEqual(skipped, { cleared: 0, freedTokens: 0 })
  assert.equal(messages[0].content[0].result.value, before)

  const bigMessages = [
    toolMessage('old', 'read', big(500_000)),
    toolMessage('recent-1', 'read', big(1_000)),
    toolMessage('recent-2', 'read', big(1_000)),
    toolMessage('recent-3', 'read', big(1_000)),
  ]
  assert.equal(clearOldToolResults({ messages: bigMessages }).cleared, 1)
  const second = clearOldToolResults({ messages: bigMessages })
  assert.equal(second.cleared, 0)
  assert.equal(estimateTokens(bigMessages) > 100_000, false)
})

test('clearOldToolResults keeps every result of a batch the model has not seen, and still clears older ones', () => {
  const batch = Array.from({ length: 6 }, (_, index) => toolMessage(`new-${index}`, 'read', big(5_000)))
  const messages = [{ role: 'assistant', content: [] }, toolMessage('old', 'read', big(500_000)), { role: 'assistant', content: [] }, ...batch]
  assert.equal(clearOldToolResults({ messages }).cleared, 1)
  assert.equal(messages[1].content[0].result.value, CLEARED_TOOL_RESULT)
  for (const message of batch) assert.equal(message.content[0].result.value, big(5_000))
})

test('clearing happens in batches, so the start of a growing session stays identical between calls', () => {
  const transcript = []
  const sent = []
  for (let turn = 0; turn < 120; turn++) {
    // An interactive session also has user turns and plain replies between tool calls.
    if (turn % 10 === 0) transcript.push({ role: 'assistant', content: [{ type: 'text', text: 'done' }] }, { role: 'user', content: [{ type: 'text', text: `request ${turn}` }] })
    transcript.push({ role: 'assistant', content: [{ type: 'tool-call', id: `t${turn}` }] }, toolMessage(`t${turn}`, 'read', `${turn}${big(8_000)}`))
    // OpenCode passes a fresh copy of the full transcript on every call.
    const messages = structuredClone(transcript)
    clearOldToolResults({ messages })
    assert.ok(estimateTokens(messages) <= 100_000, `turn ${turn} is over the trigger`)
    assert.ok(messages.slice(-6).every((message) => message.role !== 'tool' || message.content[0].result.value !== CLEARED_TOOL_RESULT))
    sent.push(messages.map((message) => JSON.stringify(message)))
  }
  const breaks = sent.slice(1).filter((messages, index) => sent[index].some((message, at) => messages[at] !== message)).length
  assert.ok(breaks >= 1 && breaks <= 3, `the prefix changed on ${breaks} of 119 calls`)
})
