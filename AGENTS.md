# Shirabe CLI

TypeScript that must run unchanged on Node and on kvik (QuickJS), which compiles the release binaries.

- `src/cli.ts` parses arguments and runs commands against a `Host`, so tests run the whole CLI with a
  fake Shirabe (`test/support.ts`). `src/main.ts` is the only file that touches the process.
- `src/shirabe.ts` talks to the API through `@shirabe-org/api`, the client generated from Shirabe's
  OpenAPI contract. Search without a credential goes through the MCP server's search tool, the only
  call Shirabe answers without an account.
- kvik has no `Intl`, `crypto`, `FormData`, `Blob` or `structuredClone`, and no `node:http`. Don't
  use them. A file the program reads at run time is not in the binary: generate a module instead, as
  `npm run skill` does for `skills/shirabe/SKILL.md`.
- `npm run check` runs the types and both test runs. Every behaviour change gets a test in `test/`.
- Releases: bump `package.json`, tag `v<version>`, then `npm publish`. The tap updates itself (README).
