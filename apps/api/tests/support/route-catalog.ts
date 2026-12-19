export type CataloguedRoute = { method: string | string[]; url: string };

// No value imports: vi.mock("fastify") loads this before fastify itself.
/** A test file passes this to vi.mock("fastify") so every route lands in `routes` as fastify registers it (onRoute). */
export function catalogingFastify(actual: typeof import("fastify"), routes: CataloguedRoute[]) {
  const factory = ((options: never) => {
    const app = actual.default(options);
    app.addHook("onRoute", (route) => { routes.push(route); });
    return app;
  }) as unknown as typeof actual.default;
  return { ...actual, default: factory, fastify: factory };
}
