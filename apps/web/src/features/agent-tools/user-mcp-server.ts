/** GET /api/mcp-servers: one of the user's own MCP servers; its key never comes back. */
export interface UserMcpServer { name: string; url: string; hasKey: boolean; createdAt: string }
