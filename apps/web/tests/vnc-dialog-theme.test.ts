/* @vitest-environment node */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the VNC connection dialog takes its colors from the theme, so its text stays readable on the light one", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const rules = [...css.matchAll(/^\.vnc-connect-[^{}]*\{[^}]*\}/gm)].map(([rule]) => rule);
  const colors = rules.flatMap((rule) => rule.match(/(?<=(?:color|background|border): )[^;]*#[^;]*/g) ?? []);
  expect(colors.length).toBeGreaterThan(8);
  expect(colors.filter((value) => !value.includes("var(--"))).toEqual([]);
});
