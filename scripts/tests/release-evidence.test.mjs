import test from 'node:test';
import assert from 'node:assert/strict';
import {validateEvidence} from '../release-evidence.mjs';
const now=Date.now();
const context={digest:'source',version:'1.0.12',runtime:'1.0.12',now};
function complete(){return {schemaVersion:1,candidateDigest:'source',launcherVersion:'1.0.12',runtimeVersion:'1.0.12',createdAt:new Date(now).toISOString(),checks:['linux','windows','macos'].flatMap(platform=>['fresh-install','upgrade','repair','docker-stopped','first-agent','profiles',...(platform==='linux'?['rollback']:[])].map(scenario=>({platform,scenario,pass:true,executed:true,exitCode:0,ready:true,artifactSha256:'a'.repeat(64),dataPreserved:true,dockerInitiallyStopped:true,nativeTaskId:'ses_proof',responseObserved:true,uiOpened:true,freeModel:true,interactiveDesktop:true,profilesObserved:['small','medium','large']})))}}
test('missing, stale, changed and plan-only evidence all block publication',()=>{
 assert.ok(validateEvidence(null,context).length);
 assert.deepEqual(validateEvidence(complete(),context),[]);
 for(const change of [e=>e.candidateDigest='old',e=>e.checks[0].executed=false,e=>e.checks.pop(),e=>e.createdAt='2000-01-01',e=>e.checks.find(x=>x.platform==='windows'&&x.scenario==='upgrade').dataPreserved=false,e=>e.checks.find(x=>x.platform==='windows').interactiveDesktop=false,e=>e.checks.find(x=>x.scenario==='profiles').profilesObserved=['small']]){const e=complete();change(e);assert.ok(validateEvidence(e,context).length);}
});
test('the Linux rollback to the previous version, with its data kept, is required',()=>{
 const missing=complete();missing.checks=missing.checks.filter(x=>x.scenario!=='rollback');
 assert.deepEqual(validateEvidence(missing,context),['linux/rollback: missing real successful proof']);
 const lost=complete();lost.checks.find(x=>x.scenario==='rollback').dataPreserved=false;
 assert.deepEqual(validateEvidence(lost,context),['linux/rollback: data preservation missing']);
});
test('no version after 1.1.6 has a Zen exception: the former 1.1.7 label waives nothing',()=>{
 for(const version of ['1.1.7','1.1.8']){
  const e=complete();e.launcherVersion=version;e.runtimeVersion=version;e.checks=e.checks.filter(x=>x.scenario!=='first-agent');
  e.knownExceptions=['linux','windows','macos'].map(platform=>({platform,scenario:'first-agent',decision:'zen-refusal-1.1.7',reason:'OpenCode Zen upstream refusal'}));
  assert.equal(validateEvidence(e,{digest:'source',version,runtime:version,now}).length,3,version);
 }
});
test('the 1.1.6-only Zen exception (operator decision efc30984) covers only a named first-agent proof of 1.1.6',()=>{
 const v116={digest:'source',version:'1.1.6',runtime:'1.1.6',now};
 const without=(versions)=>{const e=complete();e.launcherVersion=versions;e.runtimeVersion=versions;e.checks=e.checks.filter(x=>x.scenario!=='first-agent');return e;};
 const named=(platforms)=>platforms.map(platform=>({platform,scenario:'first-agent',decision:'efc30984',reason:'OpenCode Zen upstream refusal'}));
 const passes=without('1.1.6');passes.knownExceptions=named(['linux','windows','macos']);
 assert.deepEqual(validateEvidence(passes,v116),[]);
 assert.deepEqual(validateEvidence(without('1.1.6'),v116),['linux/first-agent: missing real successful proof','windows/first-agent: missing real successful proof','macos/first-agent: missing real successful proof']);
 const otherDecision=without('1.1.6');otherDecision.knownExceptions=named(['linux','windows','macos']).map(x=>({...x,decision:'other'}));
 assert.equal(validateEvidence(otherDecision,v116).length,3);
 const onePlatform=without('1.1.6');onePlatform.knownExceptions=named(['linux']);
 assert.deepEqual(validateEvidence(onePlatform,v116),['windows/first-agent: missing real successful proof','macos/first-agent: missing real successful proof']);
 const v117=without('1.1.7');v117.knownExceptions=named(['linux','windows','macos']);
 assert.equal(validateEvidence(v117,{...v116,version:'1.1.7',runtime:'1.1.7'}).length,3);
 const otherScenario=complete();otherScenario.launcherVersion='1.1.6';otherScenario.runtimeVersion='1.1.6';otherScenario.checks=otherScenario.checks.filter(x=>!(x.platform==='linux'&&x.scenario==='upgrade'));otherScenario.knownExceptions=[{platform:'linux',scenario:'upgrade',decision:'efc30984'}];
 assert.deepEqual(validateEvidence(otherScenario,v116),['linux/upgrade: missing real successful proof']);
});
test('the 1.1.9 Zen exception (operator decision 54b65a84) covers only a named first-agent proof of 1.1.9',()=>{
 const v119={digest:'source',version:'1.1.9',runtime:'1.1.9',now};
 const withoutWindows=(version)=>{const e=complete();e.launcherVersion=version;e.runtimeVersion=version;e.checks=e.checks.filter(x=>!(x.platform==='windows'&&x.scenario==='first-agent'));return e;};
 const named=(platforms,decision='54b65a84')=>platforms.map(platform=>({platform,scenario:'first-agent',decision,reason:'OpenCode Zen free limit (provider.quota) on the lab address'}));
 const passes=withoutWindows('1.1.9');passes.knownExceptions=named(['windows']);
 assert.deepEqual(validateEvidence(passes,v119),[]);
 assert.deepEqual(validateEvidence(withoutWindows('1.1.9'),v119),['windows/first-agent: missing real successful proof']);
 // Only 1.1.9's own decision, only the named platform, only first-agent; the Linux and macOS first answers stay required.
 const oldDecision=withoutWindows('1.1.9');oldDecision.knownExceptions=named(['windows'],'efc30984');
 assert.equal(validateEvidence(oldDecision,v119).length,1);
 const v1110=withoutWindows('1.1.10');v1110.knownExceptions=named(['windows']);
 assert.equal(validateEvidence(v1110,{...v119,version:'1.1.10',runtime:'1.1.10'}).length,1);
 const linuxToo=withoutWindows('1.1.9');linuxToo.checks=linuxToo.checks.filter(x=>!(x.platform==='linux'&&x.scenario==='first-agent'));linuxToo.knownExceptions=named(['windows']);
 assert.deepEqual(validateEvidence(linuxToo,v119),['linux/first-agent: missing real successful proof']);
 const otherScenario=withoutWindows('1.1.9');otherScenario.knownExceptions=named(['windows']);otherScenario.checks=otherScenario.checks.filter(x=>!(x.platform==='windows'&&x.scenario==='upgrade'));
 assert.deepEqual(validateEvidence(otherScenario,v119),['windows/upgrade: missing real successful proof']);
});
test('the 1.2.0 Zen exception (decision nous-20261106-report-25457) covers only named first-agent proofs of 1.2.0',()=>{
 const v120={digest:'source',version:'1.2.0',runtime:'1.2.0',now};
 const without=(version)=>{const e=complete();e.launcherVersion=version;e.runtimeVersion=version;e.checks=e.checks.filter(x=>x.scenario!=='first-agent');return e;};
 const named=(platforms,decision='nous-20261106-report-25457')=>platforms.map(platform=>({platform,scenario:'first-agent',decision,reason:'OpenCode Zen free limit (provider.quota) on the lab address'}));
 const passes=without('1.2.0');passes.knownExceptions=named(['linux','windows','macos']);
 assert.deepEqual(validateEvidence(passes,v120),[]);
 const oldDecision=without('1.2.0');oldDecision.knownExceptions=named(['linux','windows','macos'],'54b65a84');
 assert.equal(validateEvidence(oldDecision,v120).length,3);
 const onePlatform=without('1.2.0');onePlatform.knownExceptions=named(['linux']);
 assert.deepEqual(validateEvidence(onePlatform,v120),['windows/first-agent: missing real successful proof','macos/first-agent: missing real successful proof']);
 // A lab stamp is not 1.2.0: the exception names the release version only.
 for(const version of ['1.2.0-nous.c14','1.2.1']){const e=without(version);e.knownExceptions=named(['linux','windows','macos']);assert.equal(validateEvidence(e,{...v120,version,runtime:version}).length,3,version);}
});
test('the 1.3.1 Zen exception (decision nous-20261223-report-102044) covers only a named Windows first-agent proof of 1.3.1',()=>{
 const v131={digest:'source',version:'1.3.1',runtime:'1.3.1',now};
 const withoutWindows=(version)=>{const e=complete();e.launcherVersion=version;e.runtimeVersion=version;e.checks=e.checks.filter(x=>!(x.platform==='windows'&&x.scenario==='first-agent'));e.knownExceptions=[{platform:'windows',scenario:'first-agent',decision:'nous-20261223-report-102044',reason:'OpenCode Zen free limit (provider.quota) on the lab address'}];return e;};
 assert.deepEqual(validateEvidence(withoutWindows('1.3.1'),v131),[]);
 const unnamed=withoutWindows('1.3.1');delete unnamed.knownExceptions;
 assert.deepEqual(validateEvidence(unnamed,v131),['windows/first-agent: missing real successful proof']);
 const macToo=withoutWindows('1.3.1');macToo.checks=macToo.checks.filter(x=>!(x.platform==='macos'&&x.scenario==='first-agent'));
 assert.deepEqual(validateEvidence(macToo,v131),['macos/first-agent: missing real successful proof']);
 assert.equal(validateEvidence(withoutWindows('1.3.2'),{...v131,version:'1.3.2',runtime:'1.3.2'}).length,1);
});
test('the 1.2.7 macOS exception (engevt:zOXuCZlEnrQ0) covers only a named, untested macOS of 1.2.7',()=>{
 const v127={digest:'source',version:'1.2.7',runtime:'1.2.7',now};
 const noMac=(version)=>{const e=complete();e.launcherVersion=version;e.runtimeVersion=version;e.checks=e.checks.filter(x=>x.platform!=='macos');return e;};
 const named=(platform='macos',decision='engevt:zOXuCZlEnrQ0')=>[{platform,scenario:'all',decision,reason:'not tested: no macOS runner'}];
 const passes=noMac('1.2.7');passes.knownExceptions=named();
 assert.deepEqual(validateEvidence(passes,v127),[]);
 const unnamed=noMac('1.2.7');assert.equal(validateEvidence(unnamed,v127).length,6);
 const wrongDecision=noMac('1.2.7');wrongDecision.knownExceptions=named('macos','54b65a84');assert.equal(validateEvidence(wrongDecision,v127).length,6);
 const windows=complete();windows.launcherVersion=windows.runtimeVersion='1.2.7';windows.checks=windows.checks.filter(x=>x.platform!=='windows');windows.knownExceptions=named('windows');
 assert.ok(validateEvidence(windows,v127).length>=6);
 for(const version of ['1.2.6','1.2.8']){const e=noMac(version);e.knownExceptions=named();assert.equal(validateEvidence(e,{...v127,version,runtime:version}).length,6,version);}
});
test('the 1.3.2 Windows profiles exception (nous-20261225-report-107409) covers only the named Windows profiles of 1.3.2',()=>{
 const v132={digest:'source',version:'1.3.2',runtime:'1.3.2',now};
 const without=(version='1.3.2',platform='windows',scenario='profiles')=>{const e=complete();e.launcherVersion=e.runtimeVersion=version;e.checks=e.checks.filter(x=>!(x.platform===platform&&x.scenario===scenario));return e;};
 const named=(platform='windows',decision='nous-20261225-report-107409')=>[{platform,scenario:'profiles',decision,reason:'medium and large not tested'}];
 assert.deepEqual(validateEvidence({...without(),knownExceptions:named()},v132),[]);
 assert.deepEqual(validateEvidence(without(),v132),['windows/profiles: missing real successful proof']);
 assert.equal(validateEvidence({...without(),knownExceptions:named('windows','other')},v132).length,1);
 assert.equal(validateEvidence({...without('1.3.2','linux'),knownExceptions:named('linux')},v132).length,1);
 assert.equal(validateEvidence({...without('1.3.2','windows','upgrade'),knownExceptions:named()},v132).length,1);
 assert.equal(validateEvidence({...without('1.3.3'),knownExceptions:named()},{...v132,version:'1.3.3',runtime:'1.3.3'}).length,1);
});
