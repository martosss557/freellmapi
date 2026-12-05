import { describe, it, expect, beforeAll } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { initDb, setSetting, getSetting, getUnifiedApiKey } from '../../db/index.js';
import { mintUrlToken } from '../../services/url-tokens.js';

let app: Express;

async function post(path: string, message: unknown) {
  const server = app.listen(0, '127.0.0.1');
  if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
  const { port } = server.address() as { port: number };
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  });
  const body = await res.json().catch(() => null);
  server.close();
  return { status: res.status, body };
}

describe('MCP via URL token (/mcp/t/:token)', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    app = createApp();
    setSetting('enable_mcp', '1');
  });

  it('works headerless with a valid token and hides state-changing tools', async () => {
    const { token } = mintUrlToken('mcp-test');
    const init = await post(`/mcp/t/${token}`, { jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(init.status).toBe(200);
    expect(init.body.result.protocolVersion).toBe('2025-06-18');
    const list = await post(`/mcp/t/${token}`, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = list.body.result.tools.map((t: any) => t.name);
    expect(names).toContain('ask_freellmapi');
    expect(names).not.toContain('clear_cache');
    expect(names).not.toContain('set_routing_strategy');
    const call = await post(`/mcp/t/${token}`, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'clear_cache', arguments: {} } });
    expect(call.body.error.code).toBe(-32602);
  });

  it('rejects an unknown token', async () => {
    const r = await post('/mcp/t/bogus', { jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(r.status).toBe(401);
  });

  it('accepts the unified key in the path with the full tool set', async () => {
    const r = await post(`/mcp/t/${getUnifiedApiKey()}`, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(r.status).toBe(200);
    expect(r.body.result.tools.map((t: any) => t.name)).toContain('clear_cache');
  });
});

describe('headless provisioning env vars', () => {
  it('FREEAPI_UNIFIED_API_KEY and FREEAPI_ENABLE_MCP apply on initDb', () => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    process.env.FREEAPI_UNIFIED_API_KEY = 'freellmapi-pinned-test';
    process.env.FREEAPI_ENABLE_MCP = '1';
    try {
      initDb(':memory:');
      expect(getUnifiedApiKey()).toBe('freellmapi-pinned-test');
      expect(getSetting('enable_mcp')).toBe('1');
    } finally {
      delete process.env.FREEAPI_UNIFIED_API_KEY;
      delete process.env.FREEAPI_ENABLE_MCP;
    }
  });
});

describe('MCP spoken to the bare /v1 root', () => {
  it('routes JSON-RPC at POST /v1 to the MCP server', async () => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    const a = createApp();
    setSetting('enable_mcp', '1');
    const server = a.listen(0, '127.0.0.1');
    if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
    const { port } = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/v1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getUnifiedApiKey()}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    const body: any = await res.json();
    server.close();
    expect(res.status).toBe(200);
    expect(body.result.protocolVersion).toBe('2025-06-18');
  });
});
