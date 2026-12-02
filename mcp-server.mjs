#!/usr/bin/env node
// World Builder MCP server: lets any MCP client (Claude Desktop, Claude Code, Cursor, a local
// LLM app...) read and edit the scene, add characters / crowds / lights / cameras and render shots.
// It drives the World Builder tab that is open in a browser, through the local server's bridge:
//   1. npm start            (serves http://localhost:5173 — open it in a browser)
//   2. add this server to your MCP client:  node /path/to/world-builder/mcp-server.mjs
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools, SERVER_INFO, INSTRUCTIONS } from "./mcp-tools.mjs";

const APP = (process.env.WB_URL || "http://127.0.0.1:5173").replace(/\/$/, ""); // the server listens on loopback (IPv4)

async function call(cmd, args = {}) {
  let res;
  try {
    res = await fetch(`${APP}/api/bridge/command`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cmd, args }) });
  } catch {
    throw new Error(`World Builder isn't running at ${APP}. Run "npm start" in the world-builder folder and open ${APP} in a browser.`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Bridge error ${res.status}`);
  if (!data.ok) throw new Error(data.error || "The app reported an error.");
  return data.result;
}
const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
registerTools(server, call);
await server.connect(new StdioServerTransport());
