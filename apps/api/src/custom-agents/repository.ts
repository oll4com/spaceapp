import { createSpacePgPool } from "@space/db";
import type { CustomAgentSpec } from "./spec.js";

export type CustomAgentStatus = "QUESTIONS" | "DRAFT" | "APPROVED";
export interface CustomAgent {
  id: string; ownerUserId: string; prompt: string; status: CustomAgentStatus; questions: string[];
  /** Empty (name "") while the generator still asks questions. */
  spec: CustomAgentSpec; paneIds: string[]; createdAt: string; updatedAt: string;
}
export type CustomAgentWrite = Pick<CustomAgent, "id" | "ownerUserId" | "prompt" | "status" | "questions" | "spec">;

export interface CustomAgentRepository {
  list(owner: string): Promise<CustomAgent[]>;
  get(owner: string, id: string): Promise<CustomAgent | null>;
  save(input: CustomAgentWrite): Promise<CustomAgent>;
  addPane(owner: string, id: string, paneId: string): Promise<void>;
  byPane(paneId: string): Promise<CustomAgent | null>;
  delete(owner: string, id: string): Promise<boolean>;
  dispose(): Promise<void>;
}

export const EMPTY_SPEC: CustomAgentSpec = { name: "", persona: "", runtime: "", model: null, skills: [], tools: [], autonomy: "ASSIST", workflowRef: null };

const row = (r: Record<string, unknown>): CustomAgent => ({
  id: String(r.id), ownerUserId: String(r.owner_user_id), prompt: String(r.prompt), status: r.status as CustomAgentStatus, questions: r.questions as string[],
  spec: { name: String(r.name), persona: String(r.persona_markdown), runtime: String(r.runtime), model: (r.model as string | null) ?? null, skills: r.skills as string[],
    tools: r.tools as string[], autonomy: r.autonomy as CustomAgentSpec["autonomy"], workflowRef: (r.workflow_ref as string | null) ?? null },
  paneIds: r.pane_ids as string[], createdAt: new Date(r.created_at as string).toISOString(), updatedAt: new Date(r.updated_at as string).toISOString()
});

export class PostgresCustomAgentRepository implements CustomAgentRepository {
  private readonly pool: ReturnType<typeof createSpacePgPool>;
  constructor(url: string) { this.pool = createSpacePgPool(url, { max: 2 }); }
  private async one(sql: string, values: unknown[]) { const r = (await this.pool.query(sql, values)).rows[0]; return r ? row(r) : null; }
  async list(owner: string) { return (await this.pool.query("SELECT * FROM custom_agents WHERE owner_user_id = $1 ORDER BY updated_at DESC", [owner])).rows.map(row); }
  get(owner: string, id: string) { return this.one("SELECT * FROM custom_agents WHERE owner_user_id = $1 AND id = $2", [owner, id]); }
  async save(input: CustomAgentWrite) {
    const s = input.spec;
    return (await this.one(`INSERT INTO custom_agents (owner_user_id, id, prompt, status, questions, name, persona_markdown, runtime, model, skills, tools, autonomy, workflow_ref)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      ON CONFLICT (owner_user_id, id) DO UPDATE SET prompt = EXCLUDED.prompt, status = EXCLUDED.status, questions = EXCLUDED.questions, name = EXCLUDED.name,
        persona_markdown = EXCLUDED.persona_markdown, runtime = EXCLUDED.runtime, model = EXCLUDED.model, skills = EXCLUDED.skills, tools = EXCLUDED.tools,
        autonomy = EXCLUDED.autonomy, workflow_ref = EXCLUDED.workflow_ref, updated_at = now()
      RETURNING *`, [input.ownerUserId, input.id, input.prompt, input.status, input.questions, s.name, s.persona, s.runtime, s.model, s.skills, s.tools, s.autonomy, s.workflowRef]))!;
  }
  async addPane(owner: string, id: string, paneId: string) {
    await this.pool.query("UPDATE custom_agents SET pane_ids = array_append(pane_ids, $3), updated_at = now() WHERE owner_user_id = $1 AND id = $2", [owner, id, paneId]);
  }
  byPane(paneId: string) { return this.one("SELECT * FROM custom_agents WHERE pane_ids @> ARRAY[$1::text] LIMIT 1", [paneId]); }
  async delete(owner: string, id: string) { return ((await this.pool.query("DELETE FROM custom_agents WHERE owner_user_id = $1 AND id = $2", [owner, id])).rowCount ?? 0) > 0; }
  async dispose() { await this.pool.end(); }
}

export class InMemoryCustomAgentRepository implements CustomAgentRepository {
  private readonly rows = new Map<string, CustomAgent>();
  async list(owner: string) { return [...this.rows.values()].filter((a) => a.ownerUserId === owner).reverse(); }
  async get(owner: string, id: string) { const a = this.rows.get(id); return a?.ownerUserId === owner ? a : null; }
  async save(input: CustomAgentWrite) {
    const at = new Date().toISOString();
    const saved = { paneIds: [], createdAt: at, ...this.rows.get(input.id), ...input, updatedAt: at };
    this.rows.delete(input.id);
    this.rows.set(input.id, saved);
    return saved;
  }
  async addPane(owner: string, id: string, paneId: string) { const a = await this.get(owner, id); if (a) a.paneIds = [...a.paneIds, paneId]; }
  async byPane(paneId: string) { return [...this.rows.values()].find((a) => a.paneIds.includes(paneId)) ?? null; }
  async delete(owner: string, id: string) { return Boolean(await this.get(owner, id)) && this.rows.delete(id); }
  async dispose() {}
}
