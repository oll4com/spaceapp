// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { liveRuntime } from "../../live/live-runtime.js";
import { installSpaceRuntime } from "../../runtime/SpaceRuntime.js";
import type { PublicSiteView } from "../../live-api.js";
import { PublicSites } from "./PublicSites.js";

afterEach(() => vi.restoreAllMocks());
const site = (status: PublicSiteView["status"], id: string): PublicSiteView => ({ id, slug: `s-${id}`, url: `https://s-${id}.sites.example.com/`, title: `Site ${id}`, status,
  fileCount: 2, byteSize: 10, expiresAt: "2027-01-07T12:00:00.000Z", createdAt: "2026-12-08T12:00:00.000Z", publishedAt: null });

it("lists the sites, links only a live one, and takes it down after the confirm", async () => {
  installSpaceRuntime(liveRuntime);
  vi.spyOn(liveRuntime.api, "publicSites").mockResolvedValue({ sites: [site("LIVE", "a"), site("EXPIRED", "b")] });
  const takeDown = vi.spyOn(liveRuntime.api, "takeDownPublicSite").mockResolvedValue({ site: site("DELETED", "a") });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<PublicSites />);
  expect((await screen.findByRole("link", { name: "https://s-a.sites.example.com/" })).getAttribute("rel")).toContain("noopener");
  expect(screen.queryByRole("link", { name: /s-b/ })).toBeNull();
  expect(screen.getAllByRole("button", { name: "Take down" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Take down" }));
  await waitFor(() => expect(takeDown).toHaveBeenCalledWith("a"));
});
