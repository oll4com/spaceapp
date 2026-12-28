import { KeyRound, Loader2, ShieldCheck } from "../ui-theme/app-icons.js";
import { useState, type CSSProperties, type FormEvent } from "react";
import type { SetupClaimInput } from "@space/contracts";

type SetupField = keyof SetupClaimInput | "confirmation";
type SetupFieldErrors = Partial<Record<SetupField, string>>;

interface OwnerSetupScreenProps {
  expiresAt: string | null;
  onClaim: (input: SetupClaimInput) => Promise<void>;
}

function setupExpiryLabel(expiresAt: string | null): string | null {
  if (!expiresAt) return null;
  const expires = new Date(expiresAt);
  if (!Number.isFinite(expires.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(expires);
}

function validateSetup(input: SetupClaimInput, confirmation: string): SetupFieldErrors {
  const errors: SetupFieldErrors = {};
  if (input.token.length < 32) {
    errors.token = "The setup token must contain at least 32 characters.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
    errors.email = "Enter a valid email address.";
  }
  if (input.password.length < 12) {
    errors.password = "The password must contain at least 12 characters.";
  }
  if (input.password !== confirmation) {
    errors.confirmation = "The passwords do not match.";
  }
  return errors;
}

let linkToken: string | null = null;

// The launcher opens /#setup-token=<token>: fill the field and drop the fragment so the token leaves the address bar.
// Kept for the page's life: a remount or discarded render after the fragment is gone left the field empty (Mac rc6b 19/12).
export function readSetupTokenFragment(): string {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("setup-token");
  if (token) {
    linkToken = token;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return linkToken ?? "";
}

export function forgetSetupTokenLink() {
  linkToken = null;
}

export function OwnerSetupScreen({ expiresAt, onClaim }: OwnerSetupScreenProps) {
  const [token, setToken] = useState(readSetupTokenFragment);
  // A token from the link stays out of any input: Safari still offered "Use Strong Password" over the masked field (Mac rc6 19/12).
  const [tokenFromLink, setTokenFromLink] = useState(() => token !== "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [fieldErrors, setFieldErrors] = useState<SetupFieldErrors>({});
  const [claimError, setClaimError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const expiryLabel = setupExpiryLabel(expiresAt);

  function clearFieldError(field: SetupField) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const input = {
      token: token.trim(),
      email: email.trim(),
      password
    };
    const nextErrors = validateSetup(input, confirmation);
    setFieldErrors(nextErrors);
    setClaimError(null);
    if (Object.keys(nextErrors).length > 0) return;

    setPending(true);
    try {
      await onClaim(input);
      forgetSetupTokenLink();
    } catch (error) {
      setClaimError(error instanceof Error ? error.message : "Owner setup could not be completed.");
      setPending(false);
    }
  }

  return (
    <main className="login-shell setup-shell">
      <form className="login-panel setup-panel" onSubmit={(event) => void submit(event)} noValidate>
        <div className="brand login-brand setup-brand">
          <ShieldCheck aria-hidden="true" />
          <div>
            <h1>Create your Space owner</h1>
            <span>One private account controls this installation</span>
          </div>
        </div>

        <p className="setup-intro">
          {/* Mac rc6f: no global spaceapp command is installed; these are the commands the launcher itself prints. */}
          Use the one-time token shown at the end of <code>npx --yes run-spaceapp@latest install</code>, then choose the
          email and password you will use to sign in. If the token expires, run{" "}
          <code>npx --yes run-spaceapp@latest owner rotate-setup-token</code> and paste the new token here.
          If Windows PowerShell blocks npx, type <code>npx.cmd</code> instead.
        </p>

        <div className="setup-security-note">
          <KeyRound aria-hidden="true" />
          <p>
            The token and password are sent only in the request body. Space does not place them in
            the URL or browser storage.
          </p>
        </div>

        <section className="setup-next-steps" aria-labelledby="space-setup-next-steps-title">
          <h2 id="space-setup-next-steps-title">After you sign in</h2>
          <ol>
            <li>Register only the workspaces this installation may access.</li>
            <li>Connect one provider at a time through official login or masked credential input.</li>
            <li>Create a test room, then make a backup before any update.</li>
          </ol>
        </section>

        {expiryLabel ? <p className="setup-expiry">Setup token expires {expiryLabel}.</p> : null}

        <label htmlFor="space-owner-email">
          Owner email
          <input
            id="space-owner-email"
            name="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              clearFieldError("email");
            }}
            type="email"
            inputMode="email"
            autoComplete="username"
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? "space-owner-email-error" : undefined}
            disabled={pending}
            autoFocus
          />
        </label>
        {fieldErrors.email ? <p id="space-owner-email-error" className="form-field-error">{fieldErrors.email}</p> : null}

        {tokenFromLink && !fieldErrors.token ? (
          <p className="form-help">
            One-time setup token: filled from the install link.{" "}
            <button type="button" style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--room-accent, #67e8f9)" }} onClick={() => setTokenFromLink(false)} disabled={pending}>Enter another token</button>
          </p>
        ) : (
          <label htmlFor="space-setup-token">
            One-time setup token
            <input
              id="space-setup-token"
              name="token"
              value={token}
              onChange={(event) => {
                setToken(event.target.value);
                clearFieldError("token");
              }}
              // Masked text, not a password: Safari offered "Use Strong Password" here and could replace the prefilled token (Mac rc5 2026-12-19).
              type="text"
              style={{ WebkitTextSecurity: "disc" } as CSSProperties}
              autoComplete="one-time-code"
              spellCheck={false}
              aria-invalid={Boolean(fieldErrors.token)}
              aria-describedby={fieldErrors.token ? "space-setup-token-error" : undefined}
              disabled={pending}
            />
          </label>
        )}
        {fieldErrors.token ? <p id="space-setup-token-error" className="form-field-error">{fieldErrors.token}</p> : null}

        <label htmlFor="space-owner-password">
          New password
          <input
            id="space-owner-password"
            name="password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              clearFieldError("password");
              clearFieldError("confirmation");
            }}
            type="password"
            minLength={12}
            autoComplete="new-password"
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? "space-owner-password-error" : "space-owner-password-help"}
            disabled={pending}
          />
        </label>
        <p id="space-owner-password-help" className="form-help">Use at least 12 characters.</p>
        {fieldErrors.password ? <p id="space-owner-password-error" className="form-field-error">{fieldErrors.password}</p> : null}

        <label htmlFor="space-owner-password-confirmation">
          Confirm password
          <input
            id="space-owner-password-confirmation"
            name="passwordConfirmation"
            value={confirmation}
            onChange={(event) => {
              setConfirmation(event.target.value);
              clearFieldError("confirmation");
            }}
            type="password"
            minLength={12}
            autoComplete="new-password"
            aria-invalid={Boolean(fieldErrors.confirmation)}
            aria-describedby={fieldErrors.confirmation ? "space-owner-confirmation-error" : undefined}
            disabled={pending}
          />
        </label>
        {fieldErrors.confirmation ? (
          <p id="space-owner-confirmation-error" className="form-field-error">{fieldErrors.confirmation}</p>
        ) : null}

        {claimError ? <p className="form-error" role="alert">{claimError}</p> : null}

        <button type="submit" disabled={pending} aria-busy={pending}>
          {pending ? <Loader2 className="setup-spinner" aria-hidden="true" /> : null}
          {pending ? "Creating owner..." : "Create owner account"}
        </button>
      </form>
    </main>
  );
}
