import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { run as launch } from '../src/cli.mjs';
import { initializeInstallation } from '../src/index.mjs';

// The real probe listens on this machine's 4911, so test files running at the same time saw each other as "another program".
const run = (argv, options) => launch(argv, { portFree: async () => true, ...options });

function io() {
  let output = '';
  const stream = new Writable({write(c, e, done) { output += c; done(); }});
  return {stream, text: () => output};
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'spaceapp-automation-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const out = io(); const calls = []; const urls = []; const pings = []; const profileAtUp = [];
  const options = {
    env: {SPACEAPP_HOME:root, SPACEAPP_TELEMETRY:'0'}, platform:'linux',
    stdin:Readable.from([]), stdout:out.stream, stderr:out.stream,
    prepareDockerPath:async()=>{}, ensureDocker:async()=>({code:0}),
    inspectResources:async()=>({cpuCount:4,totalMemoryBytes:8*1024**3,freeDiskBytes:20*1024**3}),
    execute:async(spec)=>{ calls.push(spec); if(spec.command==='docker' && spec.args.includes('up')) profileAtUp.push(await readFile(join(root,'seccomp-cli.json')).then(()=>true,()=>false)); return 0; }, sleep:async()=>{},
    request:async(url,init)=>{ urls.push(url); if(url.includes('install-ping')) pings.push(JSON.parse(init.body)); return {ok:true,status:200,json:async()=>url.endsWith('/readyz')?{ok:true}:{setupRequired:true,expiresAt:null}}; }
  };
  return {root,out,calls,urls,pings,profileAtUp,options};
}
test('explicit unattended install runs the runtime, opens browser, and leaves owner choice to the user', async(t)=>{
  const f=await fixture(t);
  assert.equal(await run(['install','--non-interactive','--answers',JSON.stringify({confirm:true,profile:'light',access:'isolated',companions:false,telemetry:false,open:true})],f.options),0);
  assert.ok(f.calls.some(x=>x.command==='docker' && x.args.includes('up')));
  assert.ok(f.profileAtUp.length>0 && f.profileAtUp.every(Boolean), 'the CLI seccomp profile is in the project directory when compose starts');
  assert.ok(f.calls.some(x=>x.command==='xdg-open'));
  assert.ok(f.urls.some(x=>x.endsWith('/readyz')));
  assert.ok(!f.urls.some(x=>x.endsWith('/api/setup/claim')));
  assert.equal(JSON.parse(await readFile(join(f.root,'config.json'),'utf8')).profile,'light');
  assert.match(f.out.text(), /One-time setup token/);
});
test('a first install sends the anonymous ping only when the owner answers yes', async(t)=>{
  const answers=(telemetry)=>['install','--non-interactive','--answers',JSON.stringify({confirm:true,profile:'light',access:'isolated',companions:false,telemetry,open:false})];
  const declined=await fixture(t); delete declined.options.env.SPACEAPP_TELEMETRY;
  assert.equal(await run(answers(false),declined.options),0);
  assert.ok(!declined.urls.some(x=>x.includes('install-ping')));
  const agreed=await fixture(t); delete agreed.options.env.SPACEAPP_TELEMETRY;
  assert.equal(await run(answers(true),agreed.options),0);
  const installId=JSON.parse(await readFile(join(agreed.root,'config.json'),'utf8')).installId;
  assert.match(installId,/^[0-9a-f-]{36}$/);
  assert.match(await readFile(join(agreed.root,'runtime.env'),'utf8'),new RegExp(`^SPACEAPP_INSTALL_ID=${installId}$`,'m'));
  assert.deepEqual(agreed.pings.map(p=>[p.event,p.install_id]),[['install_started',installId],['install_completed',installId]]);
  assert.equal(agreed.pings[0].profile,'light');
  assert.equal(typeof agreed.pings[1].duration_s,'number');
  assert.doesNotMatch(await readFile(join(declined.root,'runtime.env'),'utf8'),/^SPACEAPP_INSTALL_ID=.+$/m);
});
test('install --ref carries the channel code only in an opted-in install_started, and a malformed one never fails the install', async(t)=>{
  const install=(telemetry,ref)=>['install','--ref',ref,'--non-interactive','--answers',JSON.stringify({confirm:true,profile:'light',access:'isolated',companions:false,telemetry,open:false})];
  const agreed=await fixture(t); delete agreed.options.env.SPACEAPP_TELEMETRY;
  assert.equal(await run(install(true,'HN'),agreed.options),0);
  assert.deepEqual(agreed.pings.map(p=>[p.event,p.ref]),[['install_started','hn'],['install_completed',undefined]]);
  const declined=await fixture(t); delete declined.options.env.SPACEAPP_TELEMETRY;
  assert.equal(await run(install(false,'hn'),declined.options),0);
  assert.ok(!declined.urls.some(x=>x.includes('install-ping')));
  const malformed=await fixture(t); delete malformed.options.env.SPACEAPP_TELEMETRY;
  assert.equal(await run(install(true,'me@example.com'),malformed.options),0);
  assert.equal(malformed.pings[0].event,'install_started');
  assert.ok(!('ref' in malformed.pings[0]));
});
test('a failed first install with telemetry on reports the step it stopped at', async(t)=>{
  const f=await fixture(t); delete f.options.env.SPACEAPP_TELEMETRY;
  const execute=f.options.execute;
  f.options.execute=async(spec,...rest)=>spec.command==='docker'&&spec.args.includes('pull')?1:execute(spec,...rest);
  assert.notEqual(await run(['install','--non-interactive','--answers',JSON.stringify({confirm:true,profile:'light',access:'isolated',companions:false,telemetry:true,open:false})],f.options),0);
  assert.deepEqual(f.pings.map(p=>[p.event,p.stage]),[['install_started',undefined],['install_failed','pull']]);
});
test('install_started reaches spaceapp.dev first, and a throw before the pull still ends the started install', async(t)=>{
  const f=await fixture(t); delete f.options.env.SPACEAPP_TELEMETRY;
  const request=f.options.request;
  // A slow install_started must still be recorded before the failure (it was fire-and-forget).
  f.options.request=async(url,init)=>{ if(url.includes('install-ping')&&JSON.parse(init.body).event==='install_started') await new Promise(r=>setTimeout(r,20)); return request(url,init); };
  f.options.ensureDocker=async()=>{ throw new Error('docker probe crashed'); };
  await assert.rejects(run(['install','--non-interactive','--answers',JSON.stringify({confirm:true,profile:'light',access:'isolated',companions:false,telemetry:true,open:false})],f.options),/docker probe crashed/);
  assert.deepEqual(f.pings.map(p=>[p.event,p.stage]),[['install_started',undefined],['install_failed','docker']]);
});
test('an explicit SPACEAPP_TELEMETRY at install is stored, so later updates keep the first_answer choice', async(t)=>{
  const answers=(telemetry)=>['install','--non-interactive','--answers',JSON.stringify({confirm:true,profile:'light',access:'isolated',companions:false,telemetry,open:false})];
  const stored=async(f)=>({config:JSON.parse(await readFile(join(f.root,'config.json'),'utf8')).telemetry,env:(await readFile(join(f.root,'runtime.env'),'utf8')).match(/^SPACEAPP_TELEMETRY=(.*)$/m)?.[1]});
  const optedOut=await fixture(t); optedOut.options.env.SPACEAPP_TELEMETRY='0';
  assert.equal(await run(answers(true),optedOut.options),0);
  assert.deepEqual(await stored(optedOut),{config:false,env:'false'});
  assert.ok(!optedOut.urls.some(x=>x.includes('install-ping')));
  const optedIn=await fixture(t); optedIn.options.env.SPACEAPP_TELEMETRY='1';
  assert.equal(await run(answers(false),optedIn.options),0);
  assert.deepEqual(await stored(optedIn),{config:true,env:'true'});
  assert.deepEqual(optedIn.pings.map(p=>p.event),['install_started','install_completed']);
  const answered=await fixture(t); delete answered.options.env.SPACEAPP_TELEMETRY;
  assert.equal(await run(answers(true),answered.options),0);
  assert.deepEqual(await stored(answered),{config:true,env:'true'});
});
test('noninteractive install without explicit confirm:true cannot mutate installation', async(t)=>{
  const f=await fixture(t);
  assert.equal(await run(['install','--non-interactive','--answers','{"profile":"light"}'],f.options),1);
  assert.equal(f.calls.length,0);
  await assert.rejects(readFile(join(f.root,'config.json')),{code:'ENOENT'});
});
test('doctor handles a missing installation and command help works without Docker', async(t)=>{
  const f=await fixture(t);
  assert.equal(await run(['doctor'],f.options),1);
  assert.match(f.out.text(),/FAIL Configuration/);
  f.options.prepareDockerPath=async()=>{ throw new Error('must not probe Docker'); };
  assert.equal(await run(['install','--help'],f.options),0);
});
test('doctor --fix repairs legacy configuration and requires runtime readiness',async(t)=>{
  const f=await fixture(t);
  await initializeInstallation(f.root,{version:'1.0.2'});
  const path=join(f.root,'config.json');
  const before=JSON.parse(await readFile(path,'utf8'));
  before.schemaVersion=3; before.companionsEnabled='false';
  await writeFile(path,JSON.stringify(before));
  assert.equal(await run(['doctor','--fix','--non-interactive','--answers','{"confirm":true}'],f.options),0);
  assert.equal(JSON.parse(await readFile(path,'utf8')).companionsEnabled,false);
  assert.ok(f.urls.some(x=>x.endsWith('/readyz')));
  assert.ok(!f.calls.some(x=>x.args.includes('--volumes')));
});

test('an empty database checkpoint prevents upgrade even when pg_dump exits zero',async(t)=>{
  const f=await fixture(t);await initializeInstallation(f.root,{version:'0.1.29'});
  const before=await readFile(join(f.root,'config.json'),'utf8');
  await assert.rejects(run(['install','--non-interactive','--answers','{"confirm":true,"open":false}'],f.options),/dump failed or was empty/);
  assert.equal(await readFile(join(f.root,'config.json'),'utf8'),before);
  assert.ok(f.calls.some(x=>x.args.includes('stop')));
  assert.ok(f.calls.some(x=>x.args.includes('up'))); // Resume the old version after checkpoint failure.
});

test('an upgrade checkpoints a database dump over 2 GiB (review 2026-12-24)',async(t)=>{
  const f=await fixture(t);await initializeInstallation(f.root,{version:'0.1.29'});
  f.options.execute=async(spec,io)=>{
    // Sparse: no disk is used; readFile refuses this size.
    if(spec.args?.includes('pg_dump'))await truncate(io.stdout.path,2**31+10);
    return 0;
  };
  assert.equal(await run(['install','--non-interactive','--answers','{"confirm":true,"open":false}'],f.options),0);
  assert.notEqual(JSON.parse(await readFile(join(f.root,'config.json'),'utf8')).version,'0.1.29');
});

test('local image mode never downloads registry images and requires preloaded images at startup',async(t)=>{
  const f=await fixture(t);
  assert.equal(await run(['install','--local-images','--non-interactive','--answers','{"confirm":true,"open":false}'],f.options),0);
  assert.ok(!f.calls.some(x=>x.command==='docker' && x.args.at(-1)==='pull'));
  const up=f.calls.find(x=>x.command==='docker' && x.args.includes('up'));
  assert.deepEqual(up.args.slice(up.args.indexOf('up'),up.args.indexOf('up')+3),['up','--pull','never']);
});

test('local image mode stops before startup and names each image Docker has not loaded (rc4 Windows 18/12 j)',async(t)=>{
  const f=await fixture(t);
  f.options.execute=async(spec,io)=>{ f.calls.push(spec);
    if(spec.args?.at(-1)==='--images'){io.stdout.write('ghcr.io/oll4com/spaceapp-core:1.3.0\nghcr.io/oll4com/spaceapp-cli:1.3.0\n');return 0;}
    if(spec.args?.[0]==='image')return spec.args.at(-1).includes('spaceapp-cli')?1:0;
    return 0; };
  await run(['install','--local-images','--non-interactive','--answers','{"confirm":true,"open":false}'],f.options);
  assert.match(f.out.text(),/no local copy of ghcr\.io\/oll4com\/spaceapp-cli:1\.3\.0\. Load each one/);
  assert.doesNotMatch(f.out.text(),/spaceapp-core:1\.3\.0\. Load/);
  assert.ok(!f.calls.some(x=>x.command==='docker' && x.args.includes('up')));
});

test('failed upgrade retains writes made after cutover and preserves its checkpoint without database rollback',async(t)=>{
  const f=await fixture(t);await initializeInstallation(f.root,{version:'0.1.29'});
  const secret=join(f.root,'secrets','setup-token');const original=await readFile(secret,'utf8');
  let ups=0;
  f.options.execute=async(spec,io)=>{
    f.calls.push(spec);
    if(spec.args?.includes('pg_dump'))io.stdout.write('-- PostgreSQL database dump\nSELECT 1;\n');
    if(spec.args?.includes('up') && !spec.args.includes('--wait') && ++ups===1){await writeFile(secret,'changed-during-failed-upgrade');return 17;}
    if(spec.args?.includes('ON_ERROR_STOP=1'))throw new Error('automatic database restore would lose new writes');
    return 0;
  };
  assert.equal(await run(['install','--non-interactive','--answers','{"confirm":true,"open":false}'],f.options),17);
  assert.equal(await readFile(secret,'utf8'),'changed-during-failed-upgrade');
  assert.notEqual(JSON.parse(await readFile(join(f.root,'config.json'),'utf8')).version,'0.1.29');
  assert.ok(!f.calls.some(x=>x.args?.includes('ON_ERROR_STOP=1')));
  assert.ok(!f.calls.some(x=>x.args?.includes('down')));
  assert.match(f.out.text(),/RECOVERY_REQUIRED/);
  const stop=f.calls.findIndex(x=>x.args?.includes('stop'));
  const dump=f.calls.findIndex(x=>x.args?.includes('pg_dump'));
  assert.ok(stop>=0 && dump>stop);
});
test('a trailing --log-file or --answers gives a specific error, not a usage error', async(t)=>{
  const f=await fixture(t);
  await assert.rejects(run(['up','--log-file'],f.options), /--log-file needs a file path/);
  await assert.rejects(run(['up','--answers'],f.options), /--answers needs a file path/);
  await assert.rejects(run(['--log-file'],f.options), /--log-file needs a file path/);
});
test('the --flag=value forms keep working', async(t)=>{
  const f=await fixture(t);
  assert.equal(await run(['install','--non-interactive','--answers='+JSON.stringify({confirm:true,profile:'light',access:'isolated',companions:false,telemetry:false,open:false})],f.options),0);
});
test('a fresh install on 2 CPUs says SpaceApp needs 4 CPUs before any question or Docker step (clean install 12/12)', async(t)=>{
  const f=await fixture(t);
  f.options.inspectResources=async()=>({cpuCount:2,totalMemoryBytes:8*1024**3,freeDiskBytes:20*1024**3});
  assert.equal(await run(['install','--non-interactive','--answers',JSON.stringify({confirm:true,profile:'auto',access:'isolated',companions:false,telemetry:false,open:false})],f.options),1);
  assert.match(f.out.text(), /SpaceApp needs 4 CPUs; this machine has 2/);
  assert.doesNotMatch(f.out.text(), /Which installation profile/);
  assert.ok(!f.calls.some(x=>x.command==='docker' && x.args.includes('up')));
});
