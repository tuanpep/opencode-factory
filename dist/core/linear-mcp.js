import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import { LINEAR_MCP_TOKEN } from './run-env.js';
const readOnlyEndpoint = 'https://mcp.linear.app/mcp/readonly';
const issueKey = /^([A-Z][A-Z0-9]*)-[1-9]\d*$/;
const timeout = 10_000;
const identity = z.object({ id: z.uuid(), identifier: z.string(), url: z.url() });
function requestSignal(parent) {
    const deadline = AbortSignal.timeout(timeout);
    if (!parent)
        return deadline;
    if (parent.aborted)
        return parent;
    const controller = new AbortController();
    parent.addEventListener('abort', () => controller.abort(parent.reason), { once: true, signal: deadline });
    deadline.addEventListener('abort', () => controller.abort(deadline.reason), { once: true, signal: parent });
    return controller.signal;
}
export async function checkLinearIssue({ team, key, token, fetcher = fetch }) {
    if (issueKey.exec(key)?.[1] !== team)
        throw new Error('Expected an issue key for the specified Linear team (for example: AGE AGE-31).');
    if (!token?.trim())
        throw new Error(`Set ${LINEAR_MCP_TOKEN} in the Factory process environment to a read-only Linear credential.`);
    const client = new Client({ name: 'opencode-factory', version: '1' });
    const transport = new StreamableHTTPClientTransport(new URL(readOnlyEndpoint), {
        requestInit: { headers: { Authorization: `Bearer ${token.trim()}` } },
        fetch: (input, options) => fetcher(input, { ...options, redirect: 'error', signal: requestSignal(options?.signal) }),
    });
    try {
        let result;
        try {
            await client.connect(transport, { timeout });
            result = await client.callTool({ name: 'get_issue', arguments: { id: key } }, undefined, { timeout });
        }
        catch {
            throw new Error('Linear MCP request failed. Check network access and the read-only credential.');
        }
        if (result.isError)
            throw new Error(`Linear MCP could not read ${key}. Check that the credential can access the issue.`);
        const content = Array.isArray(result.content) ? result.content : [];
        const text = content.length === 1 && content[0]?.type === 'text' ? content[0].text : undefined;
        let payload = result.structuredContent;
        if (payload === undefined && typeof text === 'string') {
            try {
                payload = JSON.parse(text);
            }
            catch { /* validated below */ }
        }
        const parsed = identity.safeParse(payload);
        if (!parsed.success || parsed.data.identifier !== key)
            throw new Error('Linear MCP returned an invalid or mismatched issue.');
        const url = new URL(parsed.data.url);
        if (url.origin !== 'https://linear.app' || url.username || url.password || !url.pathname.split('/').includes(key)) {
            throw new Error('Linear MCP returned an invalid issue URL.');
        }
        return parsed.data;
    }
    finally {
        await client.close();
    }
}
