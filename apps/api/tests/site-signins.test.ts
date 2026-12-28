import Fastify from "fastify";
import {describe, expect, it} from "vitest";
import type {BrowserHandoffRequest} from "@space/contracts";
import type {SpaceStore} from "@space/runtime";
import {registerSiteSignins, registerSiteSigninAgentRoutes, recordCompletedSiteHandoff, signinHandoffRecipe} from "../src/site-signins.js";
import {isCliBridgeRoutePath} from "../src/cli-bridge-paths.js";
import {registerFreelanceCopilotAgentRoutes} from "../src/freelance-copilot/agent-routes.js";
import {defaultFreelanceCopilotPaneMetadata} from "@space/contracts";
import {createNousTools} from "../src/nous/tools.js";
import * as bootstrap from "../src/agent-bootstrap.js";
import {mailCodeHandoff} from "../src/browser-page-readout.js";

function setup() {
 const app=Fastify();
 const store={getRoom: async(id:string)=>({ownerUserId:id==="room:b"?"user:b":"user:a"}),
   getPane:async(id:string)=>({id,roomId:"room:a",mode:"FREELANCE_COPILOT",freelanceCopilotMetadata:defaultFreelanceCopilotPaneMetadata()}),
   listActivePaneBrowserSessions:async()=>[{paneId:"pane:a",currentUrl:"https://accounts.google.com"}]} as unknown as SpaceStore;
 const repo=registerSiteSignins(app,store);
 registerSiteSigninAgentRoutes(app,{store,requireBridge:async(req,reply)=>{const token=req.headers["x-test-token"];if(!["a","b"].includes(String(token))){reply.code(401).send();return null;}return {claims:{roomId:`room:${token}`,paneId:`pane:${token}`}};}});
 const post=(body:unknown,token="a")=>app.inject({method:"POST",url:"/api/cli/site-signins",headers:{"x-test-token":token},payload:body as never});
 return {app,store,repo,post};
}
describe("shared site sign-in API",()=>{
 it("refuses a second mailed sign-in code from any pane while one is in flight or the site's limit holds (operator 18/12 EXAMPLECO Azure)",async()=>{
  const {app,repo,post}=setup();try{
   await repo.record("user:a",{site:"azure.com",accountLabel:"Exampleco",outcome:"SUCCESS",method:"EMAIL_CODE",browserProfileId:"profile:Exampleco"},"CLI:pane:first","2026-12-18T04:07:00.000Z");
   const first=await post({site:"portal.azure.com",accountLabel:"Exampleco",outcome:"CODE_REQUESTED"});
   expect(first.statusCode).toBe(200);
   const at=first.json().signin.codeRequest.at as string;
   expect(first.json().signin).toMatchObject({method:"EMAIL_CODE",browserProfileId:"profile:Exampleco",codeRequest:{by:"FREELANCE_COPILOT:pane:a"}});
   const minutes=(n:number)=>new Date(Date.parse(at)+n*60_000).toISOString();
   const code={site:"azure.com",accountLabel:"Exampleco",outcome:"CODE_REQUESTED" as const};
   await expect(repo.record("user:a",code,"CLI:pane:other",minutes(3))).rejects.toThrow(/No new sign-in code for azure\.com \(Exampleco\).*read it from the mailbox.*profile:Exampleco.*never ask the operator/);
   expect((await post({...code})).statusCode).toBeGreaterThanOrEqual(400);
   await repo.record("user:a",code,"CLI:pane:other",minutes(11));
   const limited=await repo.record("user:a",{site:"azure.com",accountLabel:"Exampleco",outcome:"COOLDOWN",reason:"reached your limit"},"CLI:pane:other",minutes(12));
   expect(limited).toMatchObject({cooldownUntil:minutes(72),method:"EMAIL_CODE",successCount:1});
   await expect(repo.record("user:a",code,"CLI:pane:third",minutes(30))).rejects.toThrow(/before .*limited code requests \(reached your limit\)/);
   await repo.record("user:a",code,"CLI:pane:third",minutes(73));
   const done=await repo.record("user:a",{site:"azure.com",accountLabel:"Exampleco",outcome:"SUCCESS"},"CLI:pane:third",minutes(74));
   expect(done).toMatchObject({codeRequest:null,cooldownUntil:null,successCount:2});
   await repo.record("user:a",code,"CLI:pane:third",minutes(75));
   expect((await repo.get("user:a","azure.com","main"))).toBeNull();
  }finally{await app.close();}
 });
 it("never hands a provider's code limit to the operator and asks for a CODE_REQUESTED before a resend",()=>{
  const ms={host:"login.microsoftonline.com",widget:false},upcloud={host:"hub.upcloud.com",widget:false};
  expect(mailCodeHandoff("CODE_LIMIT",ms,true)).toMatch(/outcome COOLDOWN.*never ask the operator to press Send code/);
  expect(mailCodeHandoff("MAIL_CODE",upcloud)).toMatch(/from:upcloud\.com.*newer than your code request.*CODE_REQUESTED.*mailboxRead: true/);
  expect(mailCodeHandoff("MAIL_CODE",upcloud,true)).toBeNull();
  expect(mailCodeHandoff("MAIL_CODE",{...upcloud,widget:true})).toBeNull();
  for(const ask of ["DEVICE_CODE","OTHER",null] as const) expect(mailCodeHandoff(ask,upcloud)).toBeNull();
 });
 it("reads and records recipes through the authenticated owner bridge and refuses credential fields",async()=>{
  const {app,post}=setup();try{
   expect(isCliBridgeRoutePath("/api/cli/site-signins")).toBe(true);
   expect(isCliBridgeRoutePath("/api/cli/site-signins-extra")).toBe(false);
   expect((await post({site:"upwork.com",outcome:"SUCCESS",method:"GOOGLE",googleAccountEmail:"sso@example.com"})).statusCode).toBe(200);
   const get=await app.inject({url:"/api/cli/site-signins?site=auth.upwork.com",headers:{"x-test-token":"a"}});
   expect(get.json().signin).toMatchObject({method:"GOOGLE",successCount:1,lastSuccessBy:"FREELANCE_COPILOT:pane:a"});
   const cred=await app.inject({url:`/api/cli/site-signins?site=${encodeURIComponent("https://u:pw@www.upwork.com/nx/login")}`,headers:{"x-test-token":"a"}});
   expect(cred.json().signin).toMatchObject({site:"upwork.com",method:"GOOGLE"});expect(cred.body).not.toMatch(/u:pw|pw@/);
   expect((await app.inject({url:"/api/cli/site-signins?site=upwork.com",headers:{"x-test-token":"b"}})).json()).toEqual({signin:null});
   const name=await app.inject({url:"/api/cli/site-signins?site=Braintrust",headers:{"x-test-token":"a"}});
   expect(name.statusCode).toBe(200);expect(name.json()).toMatchObject({signin:null,note:expect.stringMatching(/^"Braintrust" is not a site domain/)});
   expect((await post({site:"upwork.com",outcome:"CHANGED",password:"synthetic-should-never-be-stored"})).statusCode).toBeGreaterThanOrEqual(400);
   expect((await app.inject({url:"/api/cli/site-signins?site=upwork.com"})).statusCode).toBe(401);
  }finally{await app.close();}
 });
 it("returns the stored method before LOGIN/MFA handoff, preserves it after success, and ignores CAPTCHA completions",async()=>{
  const {app,store,repo}=setup();try{
   await repo.record("user:a",{site:"upwork.com",accountLabel:"main",outcome:"CHANGED",method:"GOOGLE",mailbox:"work@example.com"},"seed");
   expect(await signinHandoffRecipe(store,"user:a","https://www.upwork.com")).toMatchObject({blocked:true,signin:{method:"GOOGLE",mailbox:"work@example.com"}});
   expect((await signinHandoffRecipe(store,"user:a","https://upwork.com",true)).blocked).toBe(false);
   const handoff={handoffRequestId:"handoff:one",paneId:"pane:a",roomId:"room:a",reason:"LOGIN: [site:upwork.com] stored method tried"} as BrowserHandoffRequest;
   await recordCompletedSiteHandoff(store,handoff);await recordCompletedSiteHandoff(store,handoff);
   expect(await repo.get("user:a","upwork.com")).toMatchObject({method:"GOOGLE",successCount:1});
   await recordCompletedSiteHandoff(store,{...handoff,reason:"CAPTCHA: challenge"});
   expect((await repo.get("user:a","upwork.com"))?.successCount).toBe(1);
   await recordCompletedSiteHandoff(store,{...handoff,handoffRequestId:"handoff:two",reason:"MFA: [site:example.com] code"});
   expect(await repo.get("user:a","example.com")).toMatchObject({method:"OTHER",successCount:1});
  }finally{await app.close();}
 });
 it("Freelance state uses the stored SSO, alias and mailbox instead of channel defaults",async()=>{
  const {app,store,repo}=setup();try{
   await repo.record("user:a",{site:"arc.dev",accountLabel:"main",outcome:"CHANGED",method:"GOOGLE",siteAccountEmail:"sso@example.com",mailbox:"inbox@example.com"},"seed");
   registerFreelanceCopilotAgentRoutes(app,{settingsOf:()=>defaultFreelanceCopilotPaneMetadata().settings,listAccounts:async()=>[{channel:"ARC"}],mailboxStatus:async()=>null,runView:async()=>null,funnel:async()=>null} as never,
     {store,routeOptions:{},requireBridge:async()=>({claims:{roomId:"room:a",paneId:"pane:a",cliSessionId:"cli:a"}}),parseBody:(s,b)=>s.parse(b),parseQuery:(s,b)=>s.parse(b),audit:async()=>{}});
   const result=(await app.inject({url:"/api/cli/freelance-copilot/state"})).json();
   expect(result.channels.ARC).toMatchObject({signIn:"GOOGLE",alias:"sso@example.com",mailbox:"inbox@example.com"});
   expect(result.accounts[0].signin.method).toBe("GOOGLE");
  }finally{await app.close();}
 });
 it("Nous reads and writes the same owner-scoped recipe and records its turn as the source", async()=>{
  const {app,repo}=setup();try{
   const nous=createNousTools({siteSignins:repo} as never);
   const ctx={owner:"user:a",turnId:"nous_turn:test",callId:"call:one",traceId:"trace:one"};
   expect((await nous.execute("space_site_signin_record",{site:"auth.example.com",outcome:"SUCCESS",method:"GOOGLE"},ctx)).ok).toBe(true);
   const got=await nous.execute("space_site_signin_get",{site:"example.com"},ctx);
   expect(JSON.parse(got.result)).toMatchObject({site:"example.com",method:"GOOGLE",lastSuccessBy:"NOUS:nous_turn:test"});
   expect((await nous.execute("space_site_signin_get",{site:"example.com"},{...ctx,owner:"user:b"})).result).toBe("null");
   const name=await nous.execute("space_site_signin_get",{site:"Braintrust"},ctx);
   expect(name).toMatchObject({ok:true});expect(name.result).toMatch(/^null: "Braintrust" is not a site domain/);
   await repo.record("user:a",{site:"usebraintrust.com",accountLabel:"main",outcome:"SUCCESS",method:"GOOGLE"},"seed");
   expect(JSON.parse((await nous.execute("space_site_signin_get",{site:"Braintrust"},ctx)).result)).toMatchObject({site:"usebraintrust.com",method:"GOOGLE"});
   expect((await nous.execute("space_site_signin_get",{site:"Braintrust"},{...ctx,owner:"user:b"})).result).toMatch(/^null: "Braintrust" is not a site domain/);
   for(const form of ["APP.UseBraintrust.com.","usebraintrust.com/login?next=1","HTTPS://usebraintrust.com./x"]) expect(JSON.parse((await nous.execute("space_site_signin_get",{site:form},ctx)).result)).toMatchObject({site:"usebraintrust.com"});
   // 2026-11-22 REVIEW: a public URL with credentials and a path reads its domain's recipe; the credentials never echo.
   const cred=await nous.execute("space_site_signin_get",{site:"https://user:pw@app.usebraintrust.com/login?next=1"},ctx);
   expect(JSON.parse(cred.result)).toMatchObject({site:"usebraintrust.com"});expect(cred.result+cred.display).not.toMatch(/user:|pw@/);
   const local=await nous.execute("space_site_signin_get",{site:"https://user:pw@localhost"},ctx);expect(local.display).toBe("No site sign-in for https://localhost");
   for(const site of ["user:pw@10.0.0.1","https://user:pw@intranet","https://user:p@ss@intranet"]) expect((await nous.execute("space_site_signin_get",{site},ctx)).display).not.toMatch(/user|pw|ss@/);
   expect(local.result).toBe('null: "localhost" is not a site domain or http(s) URL of a public site (no IP address, localhost or local name) and must carry no user name or password; ask again with its public domain (e.g. app.example.com)');
   for(const form of ["Braintrust (usebraintrust.com)","<https://app.usebraintrust.com/login>","\"usebraintrust.com\""]) expect(JSON.parse((await nous.execute("space_site_signin_get",{site:form},ctx)).result)).toMatchObject({site:"usebraintrust.com"});
   // Daily Nous errors 21/11 (02:19Z ZodError on a bare site): a bare name or bare domain of one stored site answers with that site, never a failure.
   await repo.record("user:a",{site:"upwork.com",accountLabel:"main",outcome:"SUCCESS",method:"VAULT_LOGIN"},"seed");
   for(const form of ["upwork","Upwork","upwork.com","UPWORK.COM","www.upwork.com/nx/find-work/"]){const got=await nous.execute("space_site_signin_get",{site:form},ctx);expect(got.ok).toBe(true);expect(JSON.parse(got.result)).toMatchObject({site:"upwork.com",method:"VAULT_LOGIN"});}
   expect((await nous.execute("space_site_signin_get",{site:"usebraintrust.com or example.com"},ctx)).result).toMatch(/^null: .* is not a site domain/);
   // record: a non-domain site is a hold (refused, no ZodError failure); one domain in the text is recorded under it; credentials never echo.
   for(const site of ["Braintrust","https://user:pw@usebraintrust.com"]){const r=await nous.execute("space_site_signin_record",{site,outcome:"SUCCESS",method:"GOOGLE"},ctx);expect(r).toMatchObject({ok:false,refused:true});expect(r.result).toMatch(/^Nothing recorded: /);expect(r.result).not.toMatch(/user:|pw@/);}
   expect(JSON.parse((await nous.execute("space_site_signin_record",{site:"Acme (app.acme-signin.com)",outcome:"SUCCESS",method:"GOOGLE"},ctx)).result)).toMatchObject({site:"acme-signin.com"});
  }finally{await app.close();}
 });
 it("records a company's login under its own record on a shared host, never over main's (ČSOB and Allianz 23/12)",async()=>{
  const {app,store,repo,post}=setup();try{
   for(const site of ["successfactors.eu","example.com"]){
    await repo.record("user:a",{site,accountLabel:"main",outcome:"SUCCESS",method:"VAULT_LOGIN",vaultHandle:"vault_item:allianz",notes:"Allianz candidate account (AZGROUPPROD)"},"CLI:pane:first");
    await repo.record("user:a",{site,accountLabel:"C0016941732P",outcome:"CHANGED",method:"VAULT_LOGIN",vaultHandle:"vault_item:nbex"},"CLI:pane:first");
   }
   const nbex=(site:string)=>post({site,outcome:"SUCCESS",vaultHandle:"vault_item:nbex"});
   expect((await nbex("https://career5.successfactors.eu/career")).json().signin).toMatchObject({accountLabel:"C0016941732P",successCount:1});
   expect(await repo.get("user:a","successfactors.eu")).toMatchObject({vaultHandle:"vault_item:allianz",successCount:1});
   expect((await post({site:"successfactors.eu",outcome:"SUCCESS",vaultHandle:"vault_item:allianz"})).json().signin).toMatchObject({accountLabel:"main",successCount:2});
   // Nous's own record goes the same way.
   const nous=createNousTools({siteSignins:repo} as never);
   expect(JSON.parse((await nous.execute("space_site_signin_record",{site:"successfactors.eu",outcome:"SUCCESS",vaultHandle:"vault_item:nbex"},{owner:"user:a",turnId:"nous_turn:test"} as never)).result)).toMatchObject({accountLabel:"C0016941732P",successCount:2});
   // No label and no login: the company in the page's address says whose result it is; a label given on purpose wins.
   const page="https://career5.successfactors.eu/career?company=C0016941732P";
   expect((await post({site:page,outcome:"FAILURE",reason:"wrong password"})).json().signin).toMatchObject({accountLabel:"C0016941732P",lastFailureReason:"wrong password"});
   expect(JSON.parse((await nous.execute("space_site_signin_record",{site:page,outcome:"SUCCESS"},{owner:"user:a",turnId:"nous_turn:test"} as never)).result)).toMatchObject({accountLabel:"C0016941732P",successCount:3});
   expect(await repo.get("user:a","successfactors.eu")).toMatchObject({vaultHandle:"vault_item:allianz",successCount:2,lastFailureAt:null});
   expect((await post({site:page,accountLabel:"main",outcome:"SUCCESS"})).json().signin).toMatchObject({accountLabel:"main",successCount:3});
   // Reads follow the same rule: the company's page gives its own recipe, a company without one still gets main's.
   const read=async(query:string)=>JSON.parse((await nous.execute("space_site_signin_get",{site:`https://career5.successfactors.eu/career?company=${query}`},{owner:"user:a",turnId:"nous_turn:test"} as never)).result);
   expect(await read("c0016941732p")).toMatchObject({vaultHandle:"vault_item:nbex"});
   expect(await read("AZGROUPPROD")).toMatchObject({accountLabel:"main",vaultHandle:"vault_item:allianz"});
   expect((await signinHandoffRecipe(store,"user:a",page)).signin).toMatchObject({vaultHandle:"vault_item:nbex"});
   // Allianz's older record is under main: its unlabelled result stays there, no empty record hides it.
   expect((await post({site:"https://career5.successfactors.eu/career?company=AZGROUPPROD",outcome:"FAILURE"})).json().signin).toMatchObject({accountLabel:"main",vaultHandle:"vault_item:allianz"});
   expect(await read("AZGROUPPROD")).toMatchObject({accountLabel:"main",vaultHandle:"vault_item:allianz"});
   // A login main does not hold never replaces main's own.
   expect((await post({site:"https://career5.successfactors.eu/career?company=ACME",outcome:"SUCCESS",vaultHandle:"vault_item:acme"})).json().signin).toMatchObject({accountLabel:"ACME",vaultHandle:"vault_item:acme"});
   expect(await repo.get("user:a","successfactors.eu")).toMatchObject({vaultHandle:"vault_item:allianz"});
   // A company without a record gets its own, from a result or from the operator's sign-in (its handoff keeps the company), and main stays as it was.
   const before=await repo.get("user:a","successfactors.eu","main");
   expect((await post({site:"https://career5.successfactors.eu/career?company=NEWCO",outcome:"FAILURE"})).json().signin).toMatchObject({accountLabel:"NEWCO"});
   const recipe=await signinHandoffRecipe(store,"user:a","https://career5.successfactors.eu/career?company=HANDCO&lang=en");
   expect(recipe.site).toBe("successfactors.eu/?company=HANDCO");
   await recordCompletedSiteHandoff(store,{handoffRequestId:"handoff:hand",paneId:"pane:a",roomId:"room:a",reason:`LOGIN: [site:${recipe.site}] sign in`} as BrowserHandoffRequest);
   expect(await repo.get("user:a","successfactors.eu","HANDCO")).toMatchObject({successCount:1});
   expect(await repo.get("user:a","successfactors.eu","main")).toEqual(before);
   // The operator's own sign-in on a company's page counts once, for that company.
   const handoff={handoffRequestId:"handoff:nbex",paneId:"pane:a",roomId:"room:a",reason:`LOGIN: [site:${page}] sign in`} as BrowserHandoffRequest;
   await recordCompletedSiteHandoff(store,handoff);await recordCompletedSiteHandoff(store,handoff);
   expect((await repo.get("user:a","successfactors.eu"))?.successCount).toBe(3);
   expect((await repo.get("user:a","successfactors.eu","C0016941732P"))?.successCount).toBe(4);
   // Any other site: main takes the login it is given, as before.
   expect((await nbex("example.com")).json().signin).toMatchObject({accountLabel:"main",vaultHandle:"vault_item:nbex"});
  }finally{await app.close();}
 });
 it("includes the mandatory read/save rule in bootstrap and every copilot persona",()=>{
  expect(bootstrap.buildCliAgentBootstrapMarkdown()).toContain(bootstrap.SITE_SIGNIN_RULE);
  for(const build of [bootstrap.buildJobCopilotPersonaMarkdown,bootstrap.buildMailCopilotPersonaMarkdown,bootstrap.buildFreelanceCopilotPersonaMarkdown,bootstrap.buildMarketingCopilotPersonaMarkdown,bootstrap.buildSecurityCopilotPersonaMarkdown,bootstrap.buildMonitoringCopilotPersonaMarkdown,bootstrap.buildAppStudioPersonaMarkdown,bootstrap.buildDesignPersonaMarkdown,bootstrap.buildVideoPersonaMarkdown]) expect(build()).toContain(bootstrap.SITE_SIGNIN_RULE);
 });
});
