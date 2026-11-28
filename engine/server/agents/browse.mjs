// What a member's brain needs to reach the engine's own tools this turn: the team browser (browser.mjs), secret_ask and
// recall (memory.mjs). One set of tools, two ways to reach it:
//  - API brains: the engine runs the tools in-process (`call` for the browser);
//  - Claude Code and Codex: a tiny MCP server (browser-mcp.mjs) they start, which calls back into the engine over the
//    local API with the launch token (`mcp`), so the sign-off checks always run in the engine, never in the bridge.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as hub from '../browser.mjs';
import { BRIDGE_TOOLS, BROWSER_SERVER, RECALL_TOOL, RESEARCH_TOOL, isBrowserTool } from '../browser-tools.mjs';
import { tavilyConfigured } from '../tavily.mjs';
import { memoryOn } from '../memory.mjs';
import { mintBridgeToken, revokeBridgeToken } from '../bridge-token.mjs';

const BRIDGE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'browser-mcp.mjs');

/**
 * { call, mcp, allowed, release } for this member and thread. `call` is null when browsing is switched off or no Chrome is installed.
 * The bridge gets its own token for this one turn (bridge-token.mjs), never the launch token, because the brain can often read it;
 * the caller `release()`s it when the turn ends.
 */
export function browserFor(ctx, role, threadId, { emit, onRequest }) {
  const browsing = ctx.interactions?.agent?.browser?.enabled !== false && hub.browserAvailable();
  const tools = BRIDGE_TOOLS.filter((t) => (browsing || !isBrowserTool(t.name)) && (t !== RECALL_TOOL || memoryOn(ctx)) && (t !== RESEARCH_TOOL || tavilyConfigured())).map((t) => t.name);
  const token = mintBridgeToken(ctx.id, role, threadId);
  return {
    release: () => revokeBridgeToken(token),
    call: browsing ? (name, args) => hub.callTool(ctx, role, name, args, { emit, onRequest }) : null,
    mcp: {
      name: BROWSER_SERVER, command: process.env.TD_NODE_EXECUTABLE || process.execPath, args: [BRIDGE],
      env: { TD_URL: `http://127.0.0.1:${process.env.TD_PORT ?? 4317}`, TD_TOKEN: token, TD_COMPANY: ctx.id, TD_ROLE: role, TD_THREAD: threadId, TD_TOOLS: tools.join(','),
        ...(process.env.TD_DESKTOP === '1' ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
    },
    allowed: [`mcp__${BROWSER_SERVER}`],
  };
}
