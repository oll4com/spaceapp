import type { FastifyRequest } from "fastify";
import type { GatewayApiKeyRecord } from "@space/db";
import { header } from "../proxy-util.js";

/**
 * The key's account scope, narrowed by `x-space-gateway-account: gw_account:<id>` to that one account (a Codex pane pinned to one
 * ChatGPT account or Azure resource in its provider menu). A pin outside the key's scope is an empty scope, never the pool.
 */
export function accountScope(key: Pick<GatewayApiKeyRecord, "accountScopeEnabled" | "accountIds">, request: Pick<FastifyRequest, "headers">): Set<string> | null {
  const scope = key.accountScopeEnabled ? new Set(key.accountIds) : null;
  const pin = header(request, "x-space-gateway-account");
  if (!pin || !/^gw_account:[0-9a-f]{32}$/.test(pin)) return scope;
  return new Set(!scope || scope.has(pin) ? [pin] : []);
}
