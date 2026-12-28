import { describe, expect, it } from "vitest";
import type { MailOpenHit } from "@space/contracts";
import { judgeHits } from "../src/mail-hit-verdict.js";

const sent = "2026-12-03T09:00:00.000Z";
const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const hit = (over: Partial<MailOpenHit>): MailOpenHit => ({ kind: "CLICK", at: "2026-12-03T10:00:00.000Z", ip: "2a02:587::1", userAgent: chrome, url: "https://examplestore.example/el/p/a/",
  method: "GET", client: null, device: null, proxy: null, rdns: null, isp: "AS6799 Ote SA", geo: "Athens, GR", ...over });
const why = (hits: MailOpenHit[]) => judgeHits(hits, sent).map((one) => one.scanner);

// Cases from the 1-3/12 ExampleStore campaign hits (operator nous_msg:4de4dd34).
describe("mail hit verdicts", () => {
  it("keeps a reader's click on a home ISP, and a Gmail or Outlook image proxy open", () => {
    // The classifier's kinds decide, not the network's name (Φ3 (6)): an access ISP named "Cloud" is a reader's.
    expect(why([hit({ isp: "AS64501 Cloud Fibre", networkKind: "ACCESS", agentKind: "PERSON" })])).toEqual([null]);
    expect(why([hit({}), hit({ kind: "OPEN", url: null, proxy: "Google Image Proxy", rdns: "google-proxy-66-249-81-70.google.com", isp: "AS15169 Google LLC",
      userAgent: "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)" })])).toEqual([null, null]);
  });
  it("names a machine by its own request: HEAD, scanner agent, data centre, security host, Apple prefetch, Gmail delivery scan, seconds after the send", () => {
    expect(why([hit({ method: "HEAD" })])).toEqual(["HEAD request"]);
    expect(why([hit({ userAgent: "Go-http-client/2.0", agentKind: "AUTOMATED" })])).toEqual(["scanner user agent"]);
    expect(why([hit({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0", agentKind: "AUTOMATED" })])).toEqual(["scanner user agent"]);
    expect(why([hit({ userAgent: "Mozilla/5.0" })])).toEqual(["scanner user agent"]);
    expect(why([hit({ isp: "AS64500 Example Networks", networkKind: "DATACENTRE" })])).toEqual(["data-centre network"]);
    expect(why([hit({ isp: "AS8075 Microsoft Corporation" })])).toEqual(["data-centre network"]);   // Safe Links
    expect(why([hit({ isp: "AS212238 Datacamp Limited" })])).toEqual(["data-centre network"]);
    expect(why([hit({ isp: null, rdns: "mx0a-001.pphosted.com" })])).toEqual(["data-centre network"]);   // Proofpoint
    expect(why([hit({ kind: "OPEN", url: null, proxy: "Apple Mail Privacy", userAgent: "Mozilla/5.0", isp: "AS13335 Cloudflare, Inc." })])).toEqual(["Apple privacy prefetch"]);
    expect(why([hit({ kind: "OPEN", url: null, proxy: "Google Image Proxy", rdns: "rate-limited-proxy-74-125-151-168.google.com", userAgent: "Mozilla/5.0 Chrome/42.0 Edge/12.246" })]))
      .toEqual(["Gmail delivery scan"]);
    expect(why([hit({ kind: "OPEN", url: null, proxy: "Outlook proxy", isp: "AS8075 Microsoft Corporation", at: "2026-12-03T09:00:09.000Z" })])).toEqual(["within 20 s of the send"]);
  });
  it("names a mail's every link followed at once, and one mail clicked from a farm of networks", () => {
    const burst = ["a", "b", "c"].map((page, index) => hit({ url: `https://examplestore.example/p/${page}/`, at: `2026-12-03T10:00:0${index}.000Z` }));
    expect(why([...burst, hit({ at: "2026-12-03T12:00:00.000Z" })])).toEqual(["3 links within 10 s", "3 links within 10 s", "3 links within 10 s", null]);
    const farm = ["AS7922 Comcast", "AS20115 Charter", "AS701 Verizon", "AS7018 AT&T"].map((isp, index) => hit({ isp, at: `2026-12-03T1${index}:00:00.000Z` }));
    expect(why(farm)).toEqual(Array(4).fill("one mail clicked from 4 networks"));
  });
});
