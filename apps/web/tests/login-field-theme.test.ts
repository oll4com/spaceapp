/* @vitest-environment node */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

it("the sign-in fields' theme rule carries the whole :not() chain of the global dark `label input` box, or they stay black on the light card", () => {
  const box = css("styles.css").match(/^label (input(?::not\([^)]*\))+) \{/m)?.[1];
  expect(box).toBeTruthy();
  expect(css("features/ui-theme/modern-theme.css")).toContain(`.login-shell[data-ui-theme="modern"] .login-panel label ${box} {`);
});
