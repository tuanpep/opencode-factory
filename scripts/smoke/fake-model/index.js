// Test-only OpenCode plugin: answers every model HTTP request itself, so a real host can load opencode-factory
// without a provider, network, or tokens. It appends each request to $FACTORY_SMOKE_LOG for the test to inspect.
// $FACTORY_SMOKE_SCRIPT names a JSON array of turns, such as [{ "tool": "read", "args": {...} }, { "text": "done" }].
// The model plays turn N when the request already holds N tool results, so each tool call gets one answer.
import { appendFileSync, readFileSync } from 'node:fs'
import { Plugin } from '@opencode/plugin'

export const REPLY = 'FACTORY_SMOKE_OK'

function chunk(delta, finish) {
  return `data: ${JSON.stringify({ id: 'smoke', object: 'chat.completion.chunk', created: 0, model: 'echo', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
}

function scriptedTurn(body) {
  if (!process.env.FACTORY_SMOKE_SCRIPT || !Array.isArray(body?.messages)) return undefined
  const turns = JSON.parse(readFileSync(process.env.FACTORY_SMOKE_SCRIPT, 'utf8'))
  const answered = body.messages.filter((message) => message?.role === 'tool').length
  return turns[answered] ?? { text: REPLY }
}

function toolCall(turn, index) {
  const call = { index: 0, id: `call_smoke_${index}`, type: 'function', function: { name: turn.tool, arguments: JSON.stringify(turn.args ?? {}) } }
  return chunk({ role: 'assistant', content: null, tool_calls: [call] }, null) + chunk({}, 'tool_calls')
}

function reply(body, agent) {
  const turn = agent === 'title' ? undefined : scriptedTurn(body)
  if (turn?.tool && body?.stream !== false) {
    const answered = body.messages.filter((message) => message?.role === 'tool').length
    const usage = `data: ${JSON.stringify({ id: 'smoke', object: 'chat.completion.chunk', created: 0, model: 'echo', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`
    return new Response(toolCall(turn, answered) + usage + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
  }
  const text = turn?.text ?? REPLY
  if (body?.stream === false) {
    return Response.json({
      id: 'smoke', object: 'chat.completion', created: 0, model: 'echo',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
  }
  const usage = `data: ${JSON.stringify({ id: 'smoke', object: 'chat.completion.chunk', created: 0, model: 'echo', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`
  const stream = chunk({ role: 'assistant', content: text }, null) + chunk({}, 'stop') + usage + 'data: [DONE]\n\n'
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
}

export default Plugin.define({
  id: 'factory-smoke-model',
  setup: async (ctx) => {
    await ctx.session.hook('http.request', async (event) => {
      const raw = await event.request.clone().text()
      let body
      try {
        body = JSON.parse(raw)
      } catch {}
      if (process.env.FACTORY_SMOKE_LOG) {
        appendFileSync(process.env.FACTORY_SMOKE_LOG, `${JSON.stringify({ agent: event.agent, kind: event.kind, url: event.request.url, body: body ?? raw })}\n`)
      }
      event.response = reply(body, event.kind)
    })
  },
})
