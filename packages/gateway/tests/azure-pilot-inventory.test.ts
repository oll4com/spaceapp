import { expect, it } from "vitest";
import { AZURE_METADATA_URL, azureModelMetadata, azurePilotCost, createAzureMetadataSource, pilotDeployment } from "../src/providers/key-pools/azure-pilot-inventory.js";
const name = "unreleased-test-model", row = { litellm_provider: "azure", supported_endpoints: ["/v1/responses"], input_cost_per_token: .001, output_cost_per_token: .002,
  cache_read_input_token_cost: .0001, input_cost_per_token_above_2k_tokens: .002, output_cost_per_token_above_2k_tokens: .004, max_input_tokens: 12345, supports_future_reasoning_effort: true };
it("joins deployment aliases to their reported model, never an undeployed model, other provider, modality or wildcard price", () => {
  const meta = azureModelMetadata({ [`azure/${name}`]:row, 'azure/partial':{...row,output_cost_per_token_above_2k_tokens:null}, 'openai/other':row,
    'azure/audio':{...row,supported_endpoints:['/v1/audio']}, 'azure/unknown':{...row,input_cost_per_token:null} });
  expect([...meta.keys()]).toEqual([name]);
  const alias = pilotDeployment({id:'custom',model:name}, meta)!;
  expect(alias.metadata).toMatchObject({input:12345,efforts:['future']});
  expect(pilotDeployment({id:name,model:'missing'},meta)).toBeUndefined();
  expect(pilotDeployment({id:name,model:name,status:'creating'},meta)).toBeUndefined();
  expect(azurePilotCost({inputTokens:2000,cachedInputTokens:1000,outputTokens:3}, alias.metadata)).toBeCloseTo(1.106);
  expect(azurePilotCost({inputTokens:2001,cachedInputTokens:0,outputTokens:3}, alias.metadata)).toBeCloseTo(4.014);
});
it("refreshes in place, coalesces readers, retries an outage without stale prices, and sends no account headers", async () => {
  let at = 0, count = 0, fail = false, id = name;
  const read = createAzureMetadataSource(async (url, init) => { count++; expect(url).toBe(AZURE_METADATA_URL); expect(init?.headers).toBeUndefined(); expect(init?.redirect).toBe('error');
    return fail ? new Response(null,{status:503}) : Response.json({[`azure/${id}`]:row}); }, () => at);
  await Promise.all([read(),read()]); expect(count).toBe(1); expect([...(await read()).keys()]).toEqual([name]);
  at += 3600001; fail=true; expect((await read()).size).toBe(0); expect((await read()).size).toBe(0); expect(count).toBe(2);
  fail=false; at+=60001; id='provider-added'; expect([...(await read()).keys()]).toEqual([id]);
});
