import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { FakeShirabe, mcpAnswer, NEKO, Sandbox, SERVER, SHOKU, TABERU } from "./support.ts";

let sandbox: Sandbox;
beforeEach(async () => {
  sandbox = await Sandbox.create();
});
afterEach(async () => {
  await sandbox.remove();
});

const TOKEN = { SHIRABE_TOKEN: "shk_test" };

test("search without an account goes through the MCP search tool", async () => {
  const api = new FakeShirabe().on("POST /api/v1/mcp", () => mcpAnswer(TABERU));

  const { code, out } = await sandbox.run(api, ["search", "食べる"]);

  assert.equal(code, 0);
  const [call] = api.calls;
  assert.equal(call?.authorization, null);
  assert.equal(call?.body.method, "tools/call");
  assert.deepEqual(call?.body.params, { name: "search_japanese_dictionary", arguments: { query: "食べる", limit: 5 } });
  assert.equal(out, [
    "食べる【たべる】  common · JLPT N5",
    "    Ichidan verb, transitive verb",
    "  1. to eat",
    "  2. to live on (e.g. a salary); to live off",
    `  ${SERVER}/en/word/食べる-たべる`,
    "",
  ].join("\n"));
});

test("search with an API key uses the search endpoint, and --json prints its answer", async () => {
  const api = new FakeShirabe().on("POST /api/v1/search", () => ({ body: TABERU }));

  const { code, out } = await sandbox.run(api, ["search", "eat", "#jlpt:n5", "--limit", "2", "--json"], { env: TOKEN });

  assert.equal(code, 0);
  const [call] = api.calls;
  assert.equal(call?.authorization, "Bearer shk_test");
  assert.deepEqual(call?.body, { query: "eat #jlpt:n5", limit: 2 });
  assert.deepEqual(JSON.parse(out), TABERU);
});

test("--lang searches JMdict in those languages and links the Spanish pages", async () => {
  const api = new FakeShirabe().on("POST /api/v1/mcp", () => mcpAnswer(TABERU));

  const { out } = await sandbox.run(api, ["search", "食べる", "--lang", "es,en"]);

  assert.deepEqual(api.calls[0]?.body.params.arguments.filters, { sources: [{ dictionary: "jmdict", languages: ["es", "en"] }] });
  assert.match(out, /1\. comer\n/);
  assert.match(out, /2\. to live on/);
  assert.match(out, new RegExp(`${SERVER}/es/word/`));
});

test("a sentence prints a heading for each word it contains", async () => {
  const word = TABERU.segments[0]!;
  const sentence = { query: "猫食べる", segments: [{ ...word, surface: "猫" }, word] };
  const api = new FakeShirabe().on("POST /api/v1/mcp", () => mcpAnswer(sentence));

  const { out } = await sandbox.run(api, ["search", "猫食べる"]);

  assert.match(out, /^## 猫\n\n食べる【たべる】/);
  assert.match(out, /\n## 食べる\n\n/);
});

test("search says so when nothing matches", async () => {
  const api = new FakeShirabe().on("POST /api/v1/mcp", () => mcpAnswer({ query: "zzz", segments: [] }));

  const { code, out } = await sandbox.run(api, ["search", "zzz"]);

  assert.equal(code, 0);
  assert.equal(out, "No matches for zzz.\n");
});

test("kanji needs an account, and asks for one before calling Shirabe", async () => {
  const api = new FakeShirabe();

  const { code, err } = await sandbox.run(api, ["kanji", "食"]);

  assert.equal(code, 1);
  assert.match(err, /needs a Shirabe account\. Run `shirabe auth login`/);
  assert.equal(api.calls.length, 0);
});

test("kanji prints meanings, levels and readings", async () => {
  const api = new FakeShirabe().on("GET /api/v1/kanji/食", () => ({ body: SHOKU }));

  const { code, out } = await sandbox.run(api, ["kanji", "食"], { env: TOKEN });

  assert.equal(code, 0);
  assert.equal(out, [
    "食  eat, food",
    "  9 strokes · grade 2 · JLPT N5 · Kanken 9 · frequency #328",
    "  On: ショク, ジキ",
    "  Kun: く.う, た.べる",
    "  Radical: ⾷ (184, food, to eat)",
    `  ${SERVER}/en/kanji/食`,
    "",
  ].join("\n"));
});

test("parse reads stdin one text per line, and prints a word per line", async () => {
  const api = new FakeShirabe().on("POST /api/v1/parse", () => ({ body: NEKO }));

  const { code, out } = await sandbox.run(api, ["parse"], { env: TOKEN, stdin: "猫が魚を食べました。\n\n犬\n" });

  assert.equal(code, 0);
  assert.deepEqual(api.calls[0]?.body, { texts: ["猫が魚を食べました。", "犬"] });
  assert.equal(out, "猫 (ねこ)  noun\nが  prt\n食べました (たべました) → 食べる  verb, past, polite\n");
});

test("a rate limit says how long to wait", async () => {
  const api = new FakeShirabe().on("POST /api/v1/mcp", () => ({
    status: 429,
    headers: { "Retry-After": "17" },
    body: { title: "Too many requests.", detail: "30 requests/minute. Try again shortly.", code: "RATE_LIMIT_EXCEEDED" },
  }));

  const { code, err } = await sandbox.run(api, ["search", "食べる"]);

  assert.equal(code, 1);
  assert.equal(err, "shirabe: Too many requests. 30 requests/minute. Try again shortly. Try again in 17 seconds.\n");
});

test("a server that cannot be reached is named as such", async () => {
  const api = new FakeShirabe();
  api.fetch = async () => {
    throw new TypeError("fetch failed");
  };

  const { code, err } = await sandbox.run(api, ["search", "食べる"]);

  assert.equal(code, 1);
  assert.equal(err, "shirabe: Could not reach Shirabe. Check your connection.\n");
});

test("usage mistakes exit 2 without calling Shirabe", async () => {
  const api = new FakeShirabe();
  for (const args of [["define", "x"], ["search"], ["search", "x", "--limit", "99"], ["search", "x", "--lang", "xx"], ["kanji", "食", "飲"], ["search", "--nope"]]) {
    const { code, err } = await sandbox.run(api, args);
    assert.equal(code, 2, args.join(" "));
    assert.match(err, /^shirabe: /);
  }
  assert.equal(api.calls.length, 0);
});

test("--version and --help print without calling Shirabe", async () => {
  const api = new FakeShirabe();
  const { version } = (await import("../package.json", { with: { type: "json" } })).default;

  assert.equal((await sandbox.run(api, ["--version"])).out, `shirabe ${version}\n`);
  assert.match((await sandbox.run(api, ["--help"])).out, /shirabe search <query>/);
  assert.match((await sandbox.run(api, [])).out, /shirabe search <query>/);
  assert.equal(api.calls.length, 0);
});
