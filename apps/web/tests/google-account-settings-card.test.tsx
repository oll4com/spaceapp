import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GoogleAccountSettingsCard,
  maskEmail
} from "../src/features/auth/GoogleAccountSettingsCard.js";
import type { AuthMe } from "@space/contracts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GoogleAccountSettingsCard and email masking", () => {
  it("correctly masks email addresses of various formats", () => {
    expect(maskEmail("jordan77@example.invalid")).toBe("jo***77@e***e.invalid");
    expect(maskEmail("alex@example.org")).toBe("a***x@e***e.org");
    expect(maskEmail("me@test.co.uk")).toBe("m***@t***t.co.uk");
    expect(maskEmail("invalid-email")).toBe("***");
    expect(maskEmail("")).toBe("***");
  });

  it("masks Space User email by default with data-sensitive-masked attribute", () => {
    const auth: AuthMe = {
      user: {
        id: "user:operator",
        email: "jordan77@example.invalid",
        role: "ADMIN"
      },
      isAuthenticated: true,
      isSetupRequired: false,
      googleAuthEnabled: true
    };

    render(<GoogleAccountSettingsCard auth={auth} onAuthRefresh={vi.fn()} />);

    // Masked email should be rendered initially
    expect(screen.getByText("jo***77@e***e.invalid")).toBeTruthy();
    expect(screen.queryByText("jordan77@example.invalid")).toBeNull();

    const maskedElement = screen.getByText("jo***77@e***e.invalid");
    expect(maskedElement.getAttribute("data-sensitive-masked")).toBe("manual");
  });

  it("toggles email masking when clicking the eye reveal button", () => {
    const auth: AuthMe = {
      user: {
        id: "user:operator",
        email: "jordan77@example.invalid",
        role: "ADMIN"
      },
      isAuthenticated: true,
      isSetupRequired: false,
      googleAuthEnabled: true
    };

    render(<GoogleAccountSettingsCard auth={auth} onAuthRefresh={vi.fn()} />);

    const revealBtn = screen.getByRole("button", { name: "Show full email" });
    fireEvent.click(revealBtn);

    // Full email should now be visible
    expect(screen.getByText("jordan77@example.invalid")).toBeTruthy();
    expect(screen.queryByText("jo***77@e***e.invalid")).toBeNull();

    const hideBtn = screen.getByRole("button", { name: "Hide email" });
    fireEvent.click(hideBtn);

    // Email should be masked again
    expect(screen.getByText("jo***77@e***e.invalid")).toBeTruthy();
    expect(screen.queryByText("jordan77@example.invalid")).toBeNull();
  });

  it("enables Google Account Link when googleAuthEnabled is true", () => {
    const auth: AuthMe = {
      user: {
        id: "user:operator",
        email: "operator@example.com",
        role: "ADMIN"
      },
      isAuthenticated: true,
      isSetupRequired: false,
      googleAuthEnabled: true
    };

    render(<GoogleAccountSettingsCard auth={auth} onAuthRefresh={vi.fn()} />);

    const linkBtn = screen.getByRole("link", { name: /Connect Google Account/i });
    expect(linkBtn.getAttribute("href")).toBe("/api/auth/google/start?link=true");
    expect(screen.getByRole("button", { name: "About Link a Google account" })).toBeTruthy();
  });
});
