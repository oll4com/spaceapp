import Fastify from "fastify";
import { afterEach, expect, it, vi } from "vitest";
import { registerLiveRoutes } from "../src/live-routes.js";

afterEach(() => vi.unstubAllGlobals());

// Φ5: the voice model names the weather's place in `weatherPlace`; no word of the query picks it.
it("answers the weather of the place it is given, and no weather without one", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(url);
    if (url.includes("geocoding-api")) return Response.json(url.includes("Nowhere") ? {} : { results: [{ name: "Lisbon", country: "Portugal", latitude: 38.7, longitude: -9.1 }] });
    if (url.includes("api.open-meteo.com")) return Response.json({ current: { temperature_2m: 17, apparent_temperature: 16, relative_humidity_2m: 60, wind_speed_10m: 9 } });
    return Response.json({ query: { search: [] } });
  }));
  const app = Fastify();
  registerLiveRoutes(app, { config: {}, auth: {}, store: {}, routeOptions: {} } as never);
  const search = async (payload: object) => (await app.inject({ method: "POST", url: "/api/live/search", payload })).json().results as Array<{ title: string; snippet: string }>;

  expect(await search({ query: "τι καιρό κάνει", weatherPlace: "Lisbon" })).toMatchObject([{ title: "Live Weather in Lisbon, Portugal", snippet: expect.stringContaining("17°C") }]);
  expect(asked.find((url) => url.includes("/v1/forecast"))).toContain("latitude=38.7&longitude=-9.1");
  asked.length = 0;
  expect(await search({ query: "room temperature superconductor in Athens" })).toEqual([]);
  expect(await search({ query: "weather", weatherPlace: "Nowhere" })).toEqual([]);
  expect(asked.some((url) => url.includes("/v1/forecast"))).toBe(false);
  await app.close();
});
