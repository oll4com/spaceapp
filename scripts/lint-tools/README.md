# Lint compiler API

Application builds and typechecks use the root TypeScript 7 native compiler.
TypeScript 7 does not expose the JavaScript compiler API used by typescript-eslint.
This private, separately locked prefix keeps the parser on its supported TypeScript
6 compiler and prevents npm workspace hoisting from resolving it against TypeScript 7.

`npm run lint` installs this toolchain with `npm ci` before loading ESLint.
A scoped ESLint invocation needs no setup: run the root ESLint executable from the
repository root, and `eslint.mjs` installs this toolchain the same way when it is missing.
The root `typescript-api` alias supplies the same supported API to structural
repository tests; it is never the application build compiler.
