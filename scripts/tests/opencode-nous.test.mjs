import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { GATEWAY_MODEL, main, nousConfig, nousRequest, openCodeOutputReader, paneModel } from '../../deploy/docker/opencode-nous.mjs';

const token = 'tok_0123456789abcdefghij'; // synthetic MCP token; gitleaks:allow
const turn = (extra = {}) => ({ prompt: 'What waits?', system: 'You are Nous.', mcpUrl: 'http://spaceapp-core:4911/api/cli/nous/mcp', mcpToken: token, maxTurns: 40, ...extra });
const sink = () => { const chunks = []; return { chunks, stream: new Writable({ write(chunk, _encoding, done) { chunks.push(String(chunk)); done(); } }) }; };

test('a free-model Nous turn takes only a checked request and allows only Nous\'s tools, the token never in its config', () => {
  assert.deepEqual(nousRequest(turn({ stream: true })), { ...turn(), shell: false, stream: true });
  for (const request of [turn({ mcpUrl: 'http://evil.example/api/cli/other' }), turn({ mcpUrl: 'file:///api/cli/nous/mcp' }), turn({ mcpToken: 'short' }),
    turn({ maxTurns: 100 }), turn({ maxTurns: '40' }), turn({ prompt: ' ' }), turn({ system: 'x'.repeat(60_001) }), null]) {
    assert.equal(nousRequest(request), null, JSON.stringify(request)?.slice(0, 80));
  }
  const config = nousConfig(nousRequest(turn()));
  assert.deepEqual(config.permission, { '*': 'deny', read: 'allow', external_directory: 'deny', 'space_nous_*': 'allow' });
  assert.equal(config.mcp.servers.space_nous.codemode, false);
  assert.equal(config.agent.nous.steps, 40);
  assert.ok(!JSON.stringify(config).includes(token));
  assert.equal(nousConfig(nousRequest(turn({ shell: true }))).permission.shell, 'allow');
});

const gateway = { baseUrl: 'https://space.example:4911/api/nous-cloud/gateway/v1', apiKey: 'sk-sgw-syntheticsyntheticsyntheticsynthetic01' }; // synthetic key; gitleaks:allow

test('a Nous Cloud turn reaches only its SpaceApp\'s Gateway entry with a Gateway key, the key never in the config (plan clipboard:yw_pvUb_616N step 5)', () => {
  assert.deepEqual(nousRequest(turn({ gateway })).gateway, { ...gateway, route: 'auto' });
  for (const bad of [{ ...gateway, baseUrl: 'http://space.example/api/nous-cloud/gateway/v1' }, { ...gateway, baseUrl: 'https://evil.example/v1' },
    { ...gateway, apiKey: 'sk-ant-other' }, { baseUrl: gateway.baseUrl }, { ...gateway, route: 'opencode' }, { ...gateway, route: 'toString' }, 'x', null]) assert.equal(nousRequest(turn({ gateway: bad })), null, JSON.stringify(bad));
  const config = nousConfig(nousRequest(turn({ gateway })));
  assert.deepEqual(config.enabled_providers, ['space']);
  assert.equal(config.provider.space.options.baseURL, gateway.baseUrl);
  // Chat Completions (<base>/chat/completions): Codex, the step-3 default route, has no Messages path on /pools/space.
  assert.equal(config.provider.space.npm, '@ai-sdk/openai-compatible');
  assert.ok(config.provider.space.models.auto);
  assert.ok(!JSON.stringify(config).includes(gateway.apiKey));
  assert.equal(GATEWAY_MODEL, 'space/auto');
  // Without one, the free model's config as before.
  assert.equal(nousConfig(nousRequest(turn())).provider, undefined);
});

test('a Nous Cloud turn on the claude route speaks Messages, on the gemini route the Gemini API at v1beta (operator 28/11)', () => {
  const claude = nousConfig(nousRequest(turn({ gateway: { ...gateway, route: 'claude' } })));
  assert.equal(claude.provider.space.npm, '@ai-sdk/anthropic');
  assert.equal(claude.provider.space.options.baseURL, gateway.baseUrl);
  assert.ok(claude.provider.space.models.auto);
  const gemini = nousConfig(nousRequest(turn({ gateway: { ...gateway, route: 'gemini' } })));
  assert.equal(gemini.provider.space.npm, '@ai-sdk/google');
  assert.equal(gemini.provider.space.options.baseURL, 'https://space.example:4911/api/nous-cloud/gateway/v1beta');
  assert.ok(gemini.provider.space.models['gemini-3.8-flash-high']);
  for (const config of [claude, gemini]) assert.ok(!JSON.stringify(config).includes(gateway.apiKey));
});

test('the turn uses the model the Getting Started pane saved, else the first run\'s default', async () => {
  const root = await mkdtemp('/tmp/spaceapp-opencode-nous-');
  assert.equal(await paneModel(root), 'opencode/big-pickle');
  await mkdir(join(root, 'opencode'));
  await writeFile(join(root, 'opencode', 'opencode.json'), JSON.stringify({ model: 'opencode/minimax-m2.5-free' }));
  assert.equal(await paneModel(root), 'opencode/minimax-m2.5-free');
  // Only a free Zen model: a pane config pointing elsewhere does not move Nous onto a paid provider.
  await writeFile(join(root, 'opencode', 'opencode.json'), JSON.stringify({ model: 'anthropic/claude-sonnet-5-5' }));
  assert.equal(await paneModel(root), 'opencode/big-pickle');
});

test('OpenCode\'s events become Claude Code\'s stream-json, the last step\'s text is the answer and errors end as an error result', () => {
  const out = [];
  const reader = openCodeOutputReader({ stream: true }, 'opencode/big-pickle', (record) => out.push(record));
  reader.push('{"type":"step_start"}\n{"type":"text","part":{"text":"Checking."}}\n{"type":"step_finish","part":{"tokens":{"input":10,"output":2,"reasoning":1,"cache":{"read":4}}}}\n');
  reader.push('{"type":"step_start"}\n{"type":"text","part":{"text":"Two things wait."}}\n{"type":"step_fin');
  reader.push('ish","part":{"tokens":{"input":20,"output":5}}}\n');
  assert.deepEqual(out.filter((record) => record.event?.type === 'content_block_delta').map((record) => record.event.delta.text), ['Checking.', 'Two things wait.']);
  assert.deepEqual(reader.finish(0), { type: 'result', provider: 'opencode', subtype: 'success', is_error: false, result: 'Two things wait.', num_turns: 2,
    modelUsage: { 'opencode/big-pickle': { inputTokens: 30, outputTokens: 8, cacheReadInputTokens: 4 } } });
  const failed = openCodeOutputReader({ stream: false }, 'opencode/big-pickle', () => assert.fail('no drafts without stream'));
  failed.push('{"type":"text","part":{"text":"x"}}\n{"type":"error","error":{"data":{"message":"Free usage limit reached"}}}\n');
  assert.equal(failed.finish(1).result, 'Free usage limit reached');
  assert.equal(openCodeOutputReader({}, 'm', () => {}).finish(0).result, 'OpenCode gave no answer.');
  const unfinished = openCodeOutputReader({}, 'm', () => {});
  unfinished.push('{"type":"step_start"}\n{"type":"text","part":{"text":"Checking."}}\n{"type":"step_finish","part":{}}\n{"type":"step_start"}\n{"type":"text","part":{"text":"All panes idle."}}\n');
  assert.equal(unfinished.finish(0).result, 'All panes idle.');
});

test('a turn serves Nous\'s tools privately, waits for them, streams the answer and leaves nothing behind', async () => {
  const root = await mkdtemp('/tmp/spaceapp-opencode-nous-');
  const tmp = join(root, 'tmp');
  await mkdir(tmp);
  const bin = join(root, 'opencode');
  // The fake OpenCode: `serve` answers /api/mcp as connected once asked with its password; `run` reports what it got as events.
  await writeFile(bin, `#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const [mode, ...args] = process.argv.slice(2);
if (mode === 'serve') {
  require('node:http').createServer((req, res) => {
    const ok = req.headers.authorization === 'Basic ' + Buffer.from('opencode:' + process.env.OPENCODE_SERVER_PASSWORD).toString('base64');
    res.end(JSON.stringify({ data: ok ? [{ name: 'space_nous', status: { status: 'connected' } }] : [] }));
  }).listen(0, '127.0.0.1', function () { console.log('opencode server listening on http://127.0.0.1:' + this.address().port); });
} else {
  const config = readFileSync(process.env.XDG_CONFIG_HOME + '/opencode/opencode.json', 'utf8');
  const report = { args, token: process.env.SPACE_NOUS_MCP_TOKEN, gatewayKey: process.env.SPACE_NOUS_GATEWAY_KEY ?? null, config, cwd: process.cwd(), stdin: readFileSync(0, 'utf8') };
  console.log(JSON.stringify({ type: 'step_start' }));
  console.log(JSON.stringify({ type: 'text', part: { text: JSON.stringify(report) } }));
  console.log(JSON.stringify({ type: 'step_finish', part: { tokens: { input: 1, output: 1 } } }));
}
`);
  await chmod(bin, 0o755);
  const { chunks, stream } = sink();
  const code = await main(JSON.stringify(turn({ stream: true })), { env: { PATH: process.env.PATH, TMPDIR: tmp }, out: stream, binary: bin });
  const records = chunks.join('').trim().split('\n').map((line) => JSON.parse(line));
  const result = records.at(-1);
  assert.equal(code, 0, result.result);
  assert.equal(result.subtype, 'success');
  const report = JSON.parse(result.result);
  assert.deepEqual(report.args, ['--server', report.args[1], '--format', 'json', '--agent', 'nous', '--title', 'Space Nous', '--model', 'opencode/big-pickle']);
  assert.equal(report.token, token);
  assert.equal(report.stdin, 'What waits?');
  assert.ok(!report.config.includes(token));
  assert.ok(records.some((record) => record.event?.type === 'content_block_delta'));
  assert.equal(report.gatewayKey, null);
  assert.deepEqual(await readdir(tmp), []);
  // A Nous Cloud turn: model auto on the Space Gateway provider, its key only in the environment.
  const cloud = sink();
  assert.equal(await main(JSON.stringify(turn({ gateway })), { env: { PATH: process.env.PATH, TMPDIR: tmp }, out: cloud.stream, binary: bin }), 0);
  const cloudReport = JSON.parse(JSON.parse(cloud.chunks.join('').trim().split('\n').at(-1)).result);
  assert.equal(cloudReport.args.at(-1), 'space/auto');
  assert.equal(cloudReport.gatewayKey, gateway.apiKey);
  assert.ok(!cloudReport.config.includes(gateway.apiKey));
  assert.deepEqual(await readdir(tmp), []);
  const flash = sink();
  assert.equal(await main(JSON.stringify(turn({ gateway: { ...gateway, route: 'gemini' } })), { env: { PATH: process.env.PATH, TMPDIR: tmp }, out: flash.stream, binary: bin }), 0);
  assert.equal(JSON.parse(JSON.parse(flash.chunks.join('').trim().split('\n').at(-1)).result).args.at(-1), 'space/gemini-3.8-flash-high');
});
