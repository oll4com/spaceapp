# Directory entries for spaceapp-mcp (plan NdUqdzgGp_BR step 51)

Prepared only; nothing here is submitted. Each step needs `spaceapp-mcp` already on npm (its `mcpName` must equal `server.json` `name`).

- **npm** (operator RELEASE decision, first): `npm publish ./spaceapp-mcp-1.0.0.tgz` from the `npm pack` output, signed in as the npm account that publishes `run-spaceapp`. Unscoped on purpose: the `@spaceapp` scope belongs to another npm user (`epfn`).

- **MCP Registry**: `cd packages/mcp/registry && mcp-publisher login github && mcp-publisher publish` (GitHub login as the `oll4com` user, which owns the `io.github.oll4com/` namespace; `server.json`).
- **Smithery**: add the server at https://smithery.ai/new from `oll4com/spaceapp`, base directory `packages/mcp/registry` (`smithery.yaml`).
- **Glama**: copy `glama.json` to the root of `oll4com/spaceapp`, then claim the server at https://glama.ai/mcp/servers.

Bump `version` in `server.json` with every npm release.
