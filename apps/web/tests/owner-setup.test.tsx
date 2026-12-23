import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetSetupTokenLink, OwnerSetupScreen } from "../src/features/auth/OwnerSetupScreen.js";
import { LiveSpaceApp } from "../src/live/LiveSpaceApp.js";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

// api.rooms() is a single flight (single-flight-request.ts): a request a test leaves unanswered would be shared by the
// next test's reads, which then never reach fetch. Each test's unanswered requests fail when it ends.
const unanswered: Array<(reason: Error) => void> = [];
function neverAnswered() {
  return new Promise<Response>((_resolve, reject) => { unanswered.push(reject); });
}

afterEach(() => {
  forgetSetupTokenLink();
  for (const reject of unanswered.splice(0)) reject(new Error("test ended"));
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

// LiveSpaceApp renders the whole app shell and lazy-loads views such as
// Setup & connections. After the claim, that view took about 1 s on an idle
// run and longer on a loaded contributor machine (2026-10-11), which is above
// Testing Library's 1 s default wait, so these tests wait explicitly.
const APP_VIEW_WAIT = { timeout: 30_000 };

describe("first-owner setup", { timeout: 60_000 }, () => {
  it("hydrates the server image preview limit without writing a local default back", async () => {
    window.localStorage.setItem("space.cliUpload.maxImagePreviews", "8");
    const writes: unknown[] = [];
    let roomsRequested = false;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/auth/me") return jsonResponse({
        user: { id: "user:owner", email: "owner@example.com", role: "ADMIN" },
        isAuthenticated: true, isSetupRequired: false, settings: { cliImagePreviewLimit: 3 }
      });
      if (url === "/api/auth/csrf") return jsonResponse({ csrfToken: "test-only", headerName: "x-space-csrf-token" });
      if (url === "/api/user-settings") {
        writes.push(JSON.parse(String(init?.body)));
        return jsonResponse({});
      }
      if (url.startsWith("/api/rooms")) {
        roomsRequested = true;
        return neverAnswered();
      }
      throw new Error(`Unexpected request: ${url}`);
    }));
    render(<LiveSpaceApp />);
    await waitFor(() => expect(roomsRequested).toBe(true));
    expect(window.localStorage.getItem("space.cliUpload.maxImagePreviews")).toBe("3");
    expect(writes.filter(value => Object.hasOwn(value as object, "cliImagePreviewLimit"))).toEqual([]);
  });

  it("loads setup status and shows owner setup instead of operator login", async () => {
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        requests.push(url);
        if (url === "/api/setup/status") {
          return jsonResponse({
            setupRequired: true,
            expiresAt: "2099-07-23T12:15:00.000Z"
          });
        }
        if (url === "/api/auth/me") {
          return jsonResponse({
            user: null,
            isAuthenticated: false,
            isSetupRequired: true
          });
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    render(<LiveSpaceApp />);

    expect(screen.getByRole("status").textContent).toMatch(/checking.*setup/i);
    expect(await screen.findByRole("heading", { name: "Create your Space owner" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Enter" })).toBeNull();
    expect(requests).toContain("/api/setup/status");
  });

  it("shows an accessible bootstrap error with a retry action", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network unavailable");
    }));

    render(<LiveSpaceApp />);

    expect((await screen.findByRole("alert")).textContent).toMatch(/could not check.*setup/i);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("does not request setup status after an authenticated owner session is confirmed", async () => {
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        requests.push(url);
        if (url === "/api/auth/me") {
          return jsonResponse({
            user: { id: "user:owner", email: "owner@example.com", role: "ADMIN" },
            isAuthenticated: true,
            isSetupRequired: false
          });
        }
        if (url.startsWith("/api/rooms")) {
          return neverAnswered();
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    render(<LiveSpaceApp />);

    await waitFor(() => {
      expect(requests.some((req) => req.startsWith("/api/rooms"))).toBe(true);
    });
    expect(requests).not.toContain("/api/setup/status");
  });

  it("renders a production-safe operator login form", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "/api/auth/me") {
          return jsonResponse({
            user: null,
            isAuthenticated: false,
            isSetupRequired: false
          });
        }
        if (url === "/api/setup/status") {
          return jsonResponse({
            setupRequired: false,
            expiresAt: null
          });
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    render(<LiveSpaceApp />);

    const email = await screen.findByLabelText("Email") as HTMLInputElement;
    const password = screen.getByLabelText("Password") as HTMLInputElement;

    expect(email.value).toBe("");
    expect(email.id).toBe("operator-email");
    expect(email.name).toBe("email");
    expect(email.type).toBe("email");
    expect(password.id).toBe("operator-password");
    expect(password.name).toBe("password");
    expect(screen.getByText(/Self-hosted installation help:/i)).toBeTruthy();
    expect(screen.getByText(/owner reset-password/i)).toBeTruthy();
    expect(screen.getByText(/factory-reset/i)).toBeTruthy();
  });

  it("takes the setup token from the launcher link fragment, keeps it out of any input and the address bar, and survives a remount", () => {
    const token = "T".repeat(43);
    window.history.replaceState(null, "", `/#setup-token=${token}`);
    render(<OwnerSetupScreen expiresAt={null} onClaim={vi.fn(async () => undefined)} />).unmount();
    expect(window.location.hash).toBe("");

    render(<OwnerSetupScreen expiresAt={null} onClaim={vi.fn(async () => undefined)} />);
    expect(screen.queryByLabelText("One-time setup token")).toBeNull();
    expect(screen.getByText(/filled from the install link/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Enter another token" }));
    expect((screen.getByLabelText("One-time setup token") as HTMLInputElement).value).toBe(token);
  });

  it("masks the setup token without a password field, so Safari offers no strong password over it", () => {
    render(<OwnerSetupScreen expiresAt={null} onClaim={vi.fn(async () => undefined)} />);
    const input = screen.getByLabelText("One-time setup token") as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    expect(input.style.getPropertyValue("-webkit-text-security") || (input.style as unknown as Record<string, string>).webkitTextSecurity).toBe("disc");
  });

  it("shows the owner a first-run checklist before the setup claim", () => {
    render(<OwnerSetupScreen expiresAt={null} onClaim={vi.fn(async () => undefined)} />);

    expect(screen.getByText(/shown at the end of/i).textContent).toMatch(/npx --yes run-spaceapp@latest install/);
    expect(screen.getByText("npx --yes run-spaceapp@latest owner rotate-setup-token")).toBeTruthy();
    expect(screen.queryByText(/spaceapp init/i)).toBeNull();
    expect(screen.getByRole("heading", { name: "After you sign in" })).toBeTruthy();
    expect(screen.getByText(/register only the workspaces/i)).toBeTruthy();
    expect(screen.getByText(/connect one provider at a time/i)).toBeTruthy();
    expect(screen.getByText(/make a backup before any update/i)).toBeTruthy();
  });

  it("describes credential transport without claiming loopback HTTP is encrypted", () => {
    render(<OwnerSetupScreen expiresAt={null} onClaim={vi.fn(async () => undefined)} />);

    expect(screen.getByText(/sent only in the request body/i)).toBeTruthy();
    expect(screen.queryByText(/encrypted request/i)).toBeNull();
  });

  it("gives every owner setup control a stable browser form name", () => {
    render(<OwnerSetupScreen expiresAt={null} onClaim={vi.fn(async () => undefined)} />);

    expect((screen.getByLabelText("One-time setup token") as HTMLInputElement).name).toBe("token");
    expect((screen.getByLabelText("Owner email") as HTMLInputElement).name).toBe("email");
    expect((screen.getByLabelText("New password") as HTMLInputElement).name).toBe("password");
    expect((screen.getByLabelText("Confirm password") as HTMLInputElement).name).toBe("passwordConfirmation");
  });

  it("places the owner username before password-like setup controls", () => {
    const { container } = render(
      <OwnerSetupScreen expiresAt={null} onClaim={vi.fn(async () => undefined)} />
    );

    expect(
      Array.from(container.querySelectorAll("form input")).map((input) => input.getAttribute("name"))
    ).toEqual(["email", "token", "password", "passwordConfirmation"]);
  });

  it("keeps the owner setup shell vertically scrollable at normal browser zoom", async () => {
    const styles = await readFile(resolve(process.cwd(), "src/styles.css"), "utf8");
    expect(styles).toMatch(
      /\.login-shell\s*\{[\s\S]*?height:\s*100dvh;[\s\S]*?overflow-y:\s*auto;[\s\S]*?\}/
    );
    expect(styles).toMatch(
      /\.setup-shell\s*\{[\s\S]*?place-items:\s*start center;[\s\S]*?\}/
    );
  });

  it("validates token, email, password length, and confirmation before claiming", async () => {
    const onClaim = vi.fn(async () => undefined);
    render(<OwnerSetupScreen expiresAt="2099-07-23T12:15:00.000Z" onClaim={onClaim} />);

    fireEvent.change(screen.getByLabelText("One-time setup token"), {
      target: { value: "too-short" }
    });
    fireEvent.change(screen.getByLabelText("Owner email"), {
      target: { value: "not-an-email" }
    });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "12345" }
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "different" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));

    expect(await screen.findByText(/token must contain at least 32 characters/i)).toBeTruthy();
    expect(screen.getByText(/enter a valid email address/i)).toBeTruthy();
    expect(screen.getByText(/password must contain at least 12 characters/i)).toBeTruthy();
    expect(screen.getByText(/passwords do not match/i)).toBeTruthy();
    expect(onClaim).not.toHaveBeenCalled();
  });

  it("accepts an owner password with exactly twelve characters", async () => {
    const onClaim = vi.fn(async () => undefined);
    render(<OwnerSetupScreen expiresAt={null} onClaim={onClaim} />);

    fireEvent.change(screen.getByLabelText("One-time setup token"), {
      target: { value: "setup-token-value-with-at-least-thirty-two-characters" }
    });
    fireEvent.change(screen.getByLabelText("Owner email"), {
      target: { value: "owner@example.com" }
    });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "abc123ABCxyz" }
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "abc123ABCxyz" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));

    await waitFor(() => {
      expect(onClaim).toHaveBeenCalledWith({
        token: "setup-token-value-with-at-least-thirty-two-characters",
        email: "owner@example.com",
        password: "abc123ABCxyz"
      });
    });
  });

  it("claims setup without putting credentials in URLs or browser storage", async () => {
    const setupToken = "setup-token-value-with-at-least-thirty-two-characters";
    const password = "correct horse battery staple";
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    let claimed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        requests.push({ url, init });
        if (url === "/api/setup/status") {
          return jsonResponse({
            setupRequired: !claimed,
            expiresAt: claimed ? null : "2099-07-23T12:15:00.000Z"
          });
        }
        if (url === "/api/auth/me") {
          return jsonResponse(claimed
            ? {
                user: { id: "user:owner", email: "owner@example.com", role: "ADMIN" },
                isAuthenticated: true,
                isSetupRequired: false
              }
            : {
                user: null,
                isAuthenticated: false,
                isSetupRequired: true
              });
        }
        if (url === "/api/setup/claim") {
          claimed = true;
          return jsonResponse({
            user: { id: "user:owner", email: "owner@example.com", role: "ADMIN" },
            isAuthenticated: true,
            isSetupRequired: false,
            onboardingVersion: 1,
            isOnboardingComplete: false,
            starterRoomId: "room:getting-started"
          });
        }
        if (url === "/api/setup/overview") {
          return jsonResponse({
            onboardingVersion: 1,
            isComplete: false,
            completedAt: null,
            starterRoomId: "room:getting-started",
            connections: []
          });
        }
        if (url === "/api/rooms") {
          return neverAnswered();
        }
        throw new Error(`Unexpected request: ${url}`);
      })
    );

    render(<LiveSpaceApp />);
    await screen.findByRole("heading", { name: "Create your Space owner" }, APP_VIEW_WAIT);

    fireEvent.change(screen.getByLabelText("One-time setup token"), {
      target: { value: setupToken }
    });
    fireEvent.change(screen.getByLabelText("Owner email"), {
      target: { value: "owner@example.com" }
    });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: password }
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: password }
    });
    fireEvent.click(screen.getByRole("button", { name: "Create owner account" }));

    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Create your Space owner" })).toBeNull();
    }, APP_VIEW_WAIT);
    expect(await screen.findByRole("heading", { name: "Your Space" }, APP_VIEW_WAIT)).toBeTruthy();
    const claim = requests.find((request) => request.url === "/api/setup/claim");
    expect(claim?.init?.method).toBe("POST");
    expect(JSON.parse(String(claim?.init?.body))).toEqual({
      token: setupToken,
      email: "owner@example.com",
      password
    });
    expect(requests.every(({ url }) => !url.includes(setupToken) && !url.includes(password))).toBe(true);
    expect(
      Object.values(window.localStorage).every((value) =>
        !String(value).includes(setupToken) && !String(value).includes(password)
      )
    ).toBe(true);
  });
});
