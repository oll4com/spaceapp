# spaceapp-mcp

An [MCP](https://modelcontextprotocol.io) server that lets Claude Code, Codex, Cursor or any other MCP client drive your
self-hosted [SpaceApp](https://github.com/oll4com/spaceapp) workspace. It can list rooms and panes, read their status, and,
if you allow it, send prompts to your agent panes.

It runs locally over stdio and talks to your SpaceApp's HTTP API with a personal API token.

## 1. Create a token

In SpaceApp, open **Settings > Account > API tokens**:

1. Enter a name, for example `Claude Code on my laptop`, and pick when the token expires (30, 90 or 365 days).
2. Leave **Allow sending prompts to agent panes** off unless you need `space_send_prompt` (see below).
3. Click **Create token** and copy it right away. SpaceApp stores only a SHA-256 hash, so it shows the token once.

Revoke a token from the same page and it stops working on its next request.

### Why sending prompts is off by default

Every token can **read** your rooms, panes and their status. **Sending prompts** is a separate scope that you switch on
when you create the token, and reading never implies it. A prompt goes to an agent pane, and that agent can run commands
on your SpaceApp server, so a token with this scope is as powerful as you are. Give it only to clients you trust that much.
SpaceApp writes an audit line every time a token sends a prompt.

## 2. Add the server to your client

You need Node.js 20 or newer. `SPACEAPP_URL` is the address you open SpaceApp at. Plain `http://` works only for localhost.

**Claude Code**

```sh
claude mcp add spaceapp -e SPACEAPP_URL=https://spaceapp.example:4911 -e SPACEAPP_TOKEN=spaceapp_pat_... -- npx -y spaceapp-mcp
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.spaceapp]
command = "npx"
args = ["-y", "spaceapp-mcp"]
env = { SPACEAPP_URL = "https://spaceapp.example:4911", SPACEAPP_TOKEN = "spaceapp_pat_..." }
```

**Cursor** (`~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project)

```json
{
  "mcpServers": {
    "spaceapp": {
      "command": "npx",
      "args": ["-y", "spaceapp-mcp"],
      "env": { "SPACEAPP_URL": "https://spaceapp.example:4911", "SPACEAPP_TOKEN": "spaceapp_pat_..." }
    }
  }
}
```

Any other MCP client: run `npx -y spaceapp-mcp` as a stdio server with those two environment variables.

## Tools

| Tool | Scope | What it does |
| --- | --- | --- |
| `space_list_rooms` | read | Rooms the token's owner can reach |
| `space_list_panes` | read | A room's panes with mode, CLI runtime, model and status |
| `space_room_status` | read | A room's live agent status: running, idle, needs attention |
| `space_pane_status` | read | One pane in full |
| `space_send_prompt` | send_prompt | Types a prompt into an agent pane. SpaceApp refuses shells and busy agents |

Without the send_prompt scope, `space_send_prompt` answers "This SpaceApp token lacks the send_prompt scope".

## License

MIT
