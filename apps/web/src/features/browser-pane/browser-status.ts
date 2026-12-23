import { api, type BrowserStatusPayload } from "../../api.js";

let browserStatusRequest: Promise<BrowserStatusPayload> | null = null;

export function loadSharedBrowserStatus(): Promise<BrowserStatusPayload> {
  if (browserStatusRequest) return browserStatusRequest;

  const request = api.browserStatus();
  browserStatusRequest = request;
  void request.then(
    () => {
      if (browserStatusRequest === request) browserStatusRequest = null;
    },
    () => {
      if (browserStatusRequest === request) browserStatusRequest = null;
    }
  );
  return request;
}

const statusOf = (error: unknown) => (error as { status?: unknown } | null | undefined)?.status;

/** An older browser host without this v2 call. */
export const isUnavailableV2Feature = (error: unknown): boolean => [404, 405, 501].includes(statusOf(error) as number);

/** Space or its browser host did not answer (0: no response): the same call works once it is back. */
export const isBrowserHostAway = (error: unknown): boolean => [0, 502, 503].includes(statusOf(error) as number);
