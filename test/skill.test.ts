import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { SKILL } from "../src/skill.gen.ts";
import { FakeShirabe, Sandbox } from "./support.ts";

let sandbox: Sandbox;
beforeEach(async () => {
  sandbox = await Sandbox.create();
});
afterEach(async () => {
  await sandbox.remove();
});

test("the program carries the skill as it is in skills/shirabe/SKILL.md", async () => {
  const source = await readFile(new URL("../skills/shirabe/SKILL.md", import.meta.url), "utf8");
  assert.equal(SKILL, source, "run `npm run skill`");
});

test("skill prints it, and skill install writes it for every agent", async () => {
  const api = new FakeShirabe();
  const codex = join(sandbox.home, "codex-home");

  assert.equal((await sandbox.run(api, ["skill"])).out, SKILL);

  const { code, out } = await sandbox.run(api, ["skill", "install"], { env: { CODEX_HOME: codex } });
  assert.equal(code, 0);
  const paths = [
    join(sandbox.home, ".agents", "skills", "shirabe", "SKILL.md"),
    join(sandbox.home, ".claude", "skills", "shirabe", "SKILL.md"),
    join(codex, "skills", "shirabe", "SKILL.md"),
  ];
  assert.equal(out, paths.map((path) => `${path}\n`).join(""));
  for (const path of paths) assert.equal(await readFile(path, "utf8"), SKILL);
});
