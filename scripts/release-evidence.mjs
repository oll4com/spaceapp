import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const excluded=new Set(['release/acceptance.json']);
export function candidateDigest(root=process.cwd()) {
  const entries=execFileSync('git',['-C',root,'ls-files','-s','-z'],{encoding:'utf8'}).split('\0').filter(Boolean).filter(line=>!excluded.has(line.split('\t')[1]));
  return createHash('sha256').update(entries.sort().join('\0')).digest('hex');
}
// OpenCode Zen refused every free model from the lab's address, so a platform's free-model first answer may be missing
// only for these versions and only when release/acceptance.json names that version's decision for it:
// - 1.1.6: operator decision efc30984 (2026-10-18).
// - 1.1.9: operator decision 54b65a84 (2026-10-28), Windows only: OpenCode launched on Windows and reached Zen, which refused
//   every free model with provider.quota "Free usage limit reached" for the lab's address at 08:01 UTC on 2026-10-28; the
//   Linux and macOS first answers passed on the same candidate.
// - 1.2.0: decision nous-20261106-report-25457 (2026-11-06), covered by the operator's RELEASE yes on the candidate, all three
//   systems: Zen refused every free model (provider.quota, inkling-2-small-free provider.auth) from the lab's address on
//   2026-11-09/10 (candidate c14); everything up to the answer ran and the Codex first agent passed on the same installs.
// - 1.3.1: decision nous-20261223-report-102044 (2026-12-23), Windows only, as for 1.1.9: OpenCode launched on Windows and reached
//   Zen, which refused with provider.quota "Free usage limit reached" for the lab's address at 13:54 UTC on 2026-12-23; the
//   macOS and Linux arm64 first answers passed on the same candidate.
// Every other version, platform and check stays as strict as before. (1.1.7's unused entry zen-refusal-1.1.7 was removed in
// 1.1.8: every 1.1.7 first-agent check passed on a free Zen model.)
const zenFirstAnswerExceptions=Object.freeze({'1.1.6':'efc30984','1.1.9':'54b65a84','1.2.0':'nous-20261106-report-25457','1.3.1':'nous-20261223-report-102044'});
function zenExceptionApplies(evidence,version,platform){
  const decision=Object.hasOwn(zenFirstAnswerExceptions,version)?zenFirstAnswerExceptions[version]:null;
  return Boolean(decision)&&evidence?.launcherVersion===version&&Array.isArray(evidence?.knownExceptions)&&
    evidence.knownExceptions.some(entry=>entry?.platform===platform&&entry?.scenario==='first-agent'&&entry?.decision===decision);
}
// A whole platform may be untested only for these versions and only when release/acceptance.json names that decision for it:
// - 1.2.7 macOS: no macOS lab runner since 2026-11-30; Nous answer to engevt:zOXuCZlEnrQ0 (2026-12-13), under the RELEASE approval.
const platformExceptions=Object.freeze({'1.2.7':{platform:'macos',decision:'engevt:zOXuCZlEnrQ0'}});
function platformExceptionApplies(evidence,version,platform){
  const named=Object.hasOwn(platformExceptions,version)?platformExceptions[version]:null;
  return Boolean(named)&&named.platform===platform&&evidence?.launcherVersion===version&&Array.isArray(evidence?.knownExceptions)&&
    evidence.knownExceptions.some(entry=>entry?.platform===platform&&entry?.scenario==='all'&&entry?.decision===named.decision);
}
// The medium and large profiles may be untested on one platform only for these versions and only when release/acceptance.json names that decision:
// - 1.3.2 Windows: answer to nous-20261225-report-107409 (2026-12-25): the lab host's memory pressure stopped the Windows VM; small passed there, all three on Linux and macOS.
const profileExceptions=Object.freeze({'1.3.2':{platform:'windows',decision:'nous-20261225-report-107409'}});
function profileExceptionApplies(evidence,version,platform){
  const named=Object.hasOwn(profileExceptions,version)?profileExceptions[version]:null;
  return Boolean(named)&&named.platform===platform&&evidence?.launcherVersion===version&&Array.isArray(evidence?.knownExceptions)&&
    evidence.knownExceptions.some(entry=>entry?.platform===platform&&entry?.scenario==='profiles'&&entry?.decision===named.decision);
}
export function validateEvidence(evidence,{digest,version,runtime,now=Date.now()}={}) {
  const failures=[];
  if(evidence?.schemaVersion!==1)failures.push('Missing supported evidence schema');
  if(evidence?.candidateDigest!==digest)failures.push('Candidate source differs from tested source');
  if(evidence?.launcherVersion!==version||evidence?.runtimeVersion!==runtime)failures.push('Tested versions do not match package versions');
  const age=now-Date.parse(evidence?.createdAt);
  if(!Number.isFinite(age)||age<0||age>7*86400000)failures.push('Evidence must be at most seven days old');
  for(const platform of ['linux','windows','macos']) {
    if(platformExceptionApplies(evidence,version,platform))continue;
    // rollback (Linux lab box): previous npm version -> candidate, data written, `run-spaceapp rollback`, the data is there on the previous version.
    for(const scenario of ['fresh-install','upgrade','repair','docker-stopped','first-agent','profiles',...(platform==='linux'?['rollback']:[])]) {
      if(scenario==='first-agent'&&zenExceptionApplies(evidence,version,platform))continue;
      if(scenario==='profiles'&&profileExceptionApplies(evidence,version,platform))continue;
      const proof=evidence?.checks?.find(x=>x.platform===platform&&x.scenario===scenario);
      if(!proof||proof.pass!==true||proof.executed!==true||proof.exitCode!==0||proof.ready!==true||!proof.artifactSha256?.match(/^[a-f0-9]{64}$/)) {failures.push(`${platform}/${scenario}: missing real successful proof`);continue;}
      if(['upgrade','repair','docker-stopped','rollback'].includes(scenario)&&proof.dataPreserved!==true)failures.push(`${platform}/${scenario}: data preservation missing`);
      if(scenario==='docker-stopped'&&proof.dockerInitiallyStopped!==true)failures.push(`${platform}: stopped Docker not exercised`);
      if(scenario==='first-agent'&&(!proof.nativeTaskId||proof.responseObserved!==true||proof.uiOpened!==true||proof.freeModel!==true))failures.push(`${platform}: first agent execution incomplete`);
      if(scenario==='profiles'&&(!['small','medium','large'].every(profile=>proof.profilesObserved?.includes(profile))||proof.dataPreserved!==true))failures.push(`${platform}: three profile transitions and data preservation required`);
      if(platform==='windows'&&proof.interactiveDesktop!==true)failures.push(`windows/${scenario}: graphical sign-in required`);
    }
  }
  return failures;
}
export async function checkReleaseEvidence(root=process.cwd()) {
  const dirty=execFileSync("git",["-C",root,"status","--porcelain"],{encoding:"utf8"}).trim();
  if(dirty) throw new Error("Commit the candidate and acceptance evidence before release validation");
  const pkg=JSON.parse(await readFile(resolve(root,'packages/run-spaceapp/package.json'),'utf8'));
  let evidence=null;try{evidence=JSON.parse(await readFile(resolve(root,'release/acceptance.json'),'utf8'));}catch{}
  const failures=validateEvidence(evidence,{digest:candidateDigest(root),version:pkg.version,runtime:pkg.spaceappRuntimeVersion});
  if(failures.length)throw new Error('Release blocked:\n'+failures.map(x=>' - '+x).join('\n'));
  return evidence;
}
if(process.argv[1]===fileURLToPath(import.meta.url))checkReleaseEvidence().then(()=>console.log('Exact candidate acceptance verified')).catch(e=>{console.error(e.message);process.exitCode=1;});
