// ESLint baseline (plan item 3.5). Every rule reports a warning only; `npm run lint` fails above
// its --max-warnings ceiling, which the merge queue checks through test:deploy (lint-ceiling.test.mjs).
// Once the count is stable, rules can become errors for new code. Formatting is not linted: a mass reformat would
// touch protected terminal and room-switch code.
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "./scripts/lint-tools/eslint.mjs";
import noTextHeuristics from "./scripts/lint-rules/no-text-heuristics.mjs";

/** Turns every configured rule severity into "warn". */
function warnOnly(configs) {
  return configs.map((config) => {
    if (!config.rules) return config;
    const rules = {};
    for (const [name, value] of Object.entries(config.rules)) {
      if (value === "off" || value === 0 || (Array.isArray(value) && (value[0] === "off" || value[0] === 0))) rules[name] = value;
      else rules[name] = Array.isArray(value) ? ["warn", ...value.slice(1)] : "warn";
    }
    return { ...config, rules };
  });
}

export default [
  {
    ignores: [
      "**/node_modules/**", "**/dist/**", "**/dist-*/**", "**/build/**", "**/coverage/**",
      "var/**", "backups/**", "bin/**", "secrets/**", "deploy/**",
      "apps/mobile/**", "apps/desktop/release/**", "**/*.min.js", "apps/web/public/**",
      // the public 1.2.0 restore, kept byte for byte as the round-trip test's target
      "scripts/tests/fixtures/spaceapp-1.2/**",
      // esbuild bundle of space-import-config.mjs and the packages it imports (linted at their source); 875 warnings of generated code
      "scripts/space-import-standalone.mjs"
    ]
  },
  ...warnOnly([
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
      files: ["**/*.{ts,tsx,mts,cts}"],
      rules: {
        // TypeScript checks these already.
        "no-undef": "off",
        "no-redeclare": "off",
        // `const { secret: _secret, ...safe } = row` is how this codebase drops a field; only that sibling is exempt.
        "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }]
      }
    },
    {
      files: ["apps/web/src/**/*.{ts,tsx}"],
      plugins: { "react-hooks": reactHooks },
      rules: {
        "react-hooks/rules-of-hooks": "warn",
        "react-hooks/exhaustive-deps": "warn"
      }
    }
  ]),
  {
    // An error, not a warning: today's cases are in eslint-suppressions.json, a fix must prune its line (ESLint exits 2 otherwise).
    files: ["apps/*/src/**/*.{ts,tsx,js,mjs}", "apps/worker/**/*.{ts,js,mjs}", "apps/extension/**/*.{ts,js,mjs}", "packages/*/src/**/*.{ts,tsx,js,mjs}"],
    ignores: ["**/*.test.*", "**/tests/**", "**/__tests__/**", "apps/api/src/cli-adapters/**", "apps/web/src/cli-adapters/**"],
    plugins: { space: { rules: { "no-text-heuristics": noTextHeuristics } } },
    rules: { "space/no-text-heuristics": "error" }
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: { ...globals.node } }
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser } }
  }
];
