import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { main } from '../dist/cli/factory.js'
import { checkLinearIssue } from '../dist/core/linear-mcp.js'
import { LINEAR_MCP_TOKEN, phaseEnvironment } from '../dist/core/run-env.js'
import { commandEnv } from '../dist/core/stations.js'

const issue = {
  id: '66a30c94-1a46-440c-97f3-d87714266e09', identifier: 'AGE-31',
  url: 'https://linear.app/example/issue/AGE-31/example',
}

test('standalone check uses read-only MCP and validates the returned issue', async (t) => {
  let returned = issue
  const calls = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.method === 'GET') return res.writeHead(405).end()
    const request = JSON.parse(body)
    calls.push({ auth: req.headers.authorization, method: request.method, params: request.params })
    if (request.method === 'notifications/initialized') return res.writeHead(202).end()
    const result = request.method === 'initialize'
      ? { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
      : { content: [{ type: 'text', text: JSON.stringify(returned) }] }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const check = () => checkLinearIssue({ team: 'AGE', key: 'AGE-31', token: 'fixture-token', fetcher: (input, options) => {
    assert.equal(String(input), 'https://mcp.linear.app/mcp/readonly')
    assert.equal(options.redirect, 'error')
    return fetch(`http://127.0.0.1:${server.address().port}/`, options)
  } })
  assert.deepEqual(await check(), issue)
  assert.deepEqual(calls.map((x) => x.method), ['initialize', 'notifications/initialized', 'tools/call'])
  assert.ok(calls.every((x) => x.auth === 'Bearer fixture-token'))
  assert.deepEqual(calls.at(-1).params, { name: 'get_issue', arguments: { id: 'AGE-31' } })
  returned = { ...issue, identifier: 'OTHER-31' }
  await assert.rejects(check(), /mismatched issue/)
})

test('CLI rejects missing credentials, other teams and phase invocations before a request', async () => {
  const args = ['linear-check', 'AGE', 'AGE-31']
  await assert.rejects(main(args, {}), /Set FACTORY_LINEAR_MCP_TOKEN/)
  await assert.rejects(main(['linear-check', 'AGE', 'OTHER-31'], {}), /specified Linear team/)
  await assert.rejects(main(args, { FACTORY_RUN: 'run', [LINEAR_MCP_TOKEN]: 'secret' }), /phase run cannot/)
})

test('Factory does not pass its Linear credential to runners or check commands, even by explicit opt-in', () => {
  const env = { [LINEAR_MCP_TOKEN]: 'secret', [LINEAR_MCP_TOKEN.toLowerCase()]: 'secret', PATH: '/bin' }
  const names = Object.keys(env)
  for (const policy of ['scrub', 'allowlist']) assert.deepEqual(phaseEnvironment(env, policy, names).env, { PATH: '/bin' })
  assert.deepEqual(commandEnv(names, env), { CI: '1', PATH: '/bin' })
})
