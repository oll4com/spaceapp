import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NousProgram } from "@space/contracts";
import { NousCredits } from "../src/features/nous/NousCredits.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

// Credits (operator 20/12): one lane card per approved credit, the trouble first, with what to do.
const day = 86_400_000, now = Date.now(), at = (days: number) => new Date(now + days * day).toISOString();
const usd = (value: number) => ({ text: `$${value}`, value, currency: "USD" });
const program = (id: string, parent: string, used: number, untilDays: number) => ({ id, page: "startup", parent, program: parent, project: "SpaceApp", status: "APPROVED",
  decidedAt: at(-30), appliedAt: null, validUntil: null, usage: null, benefits: [{ what: `${parent} credits`, account: null, perMonth: null, total: usd(1000), used: usd(used),
    remaining: null, usageAt: at(0), validUntil: at(untilDays), status: "ACTIVE", source: null, notes: null, allocations: [] }] }) as unknown as NousProgram;

beforeEach(() => {
  installSpaceRuntime(liveRuntime);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/nous/programs")
    ? Response.json({ programs: [program("civo", "Civo", 500, 30), program("azure", "Microsoft", 600, 180)] }) : Response.json({})));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shows each credit as a lane, the one running out early first with its pause date", async () => {
  render(<NousCredits active />);
  const cards = await screen.findAllByRole("region", { name: /Civo|Microsoft/ });
  expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual(["Microsoft Microsoft", "Civo Civo"]);
  expect(within(cards[0]!).getByText("Runs out early")).toBeTruthy();
  expect(within(cards[0]!).getByText(/^Pause until .+, or keep under \$2\.22 a day$/)).toBeTruthy();
  expect(within(cards[1]!).getByText("On track")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Credits summary" })).getByText("Runs out early").parentElement!.textContent).toBe("Runs out early1");
});
