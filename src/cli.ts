import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import type { SearchRequest, SearchSource } from "@shirabe-org/api";
import manifest from "../package.json" with { type: "json" };
import { CredentialStore } from "./credentials.ts";
import { formatKanji, formatParse, formatSearch, type Display } from "./format.ts";
import { ApiError, Shirabe } from "./shirabe.ts";
import { SKILL } from "./skill.gen.ts";

export const VERSION = manifest.version;
const DEFAULT_SERVER = "https://shirabe.org";
const LANGUAGES = ["ja", "en", "es", "fr", "de", "nl", "ru", "sv", "hu", "sl"];

// Everything the CLI touches outside itself, so a test can run it whole.
export interface Host {
  args: string[];
  env: Record<string, string | undefined>;
  home: string;
  interactive: boolean;
  out: (text: string) => void;
  err: (text: string) => void;
  stdin: () => Promise<string>;
  fetch: typeof fetch;
  open: (url: string) => void;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

class UsageError extends Error {}

const USAGE = `Look up Japanese with the Shirabe dictionary.

Usage:
  shirabe search <query>       Words for Japanese, a reading, romaji or an English meaning
  shirabe kanji <character>    A kanji's meanings, readings, stroke count and levels
  shirabe parse <text>         Split Japanese text into words, with readings and dictionary forms
  shirabe auth login           Sign in to your Shirabe account in the browser
  shirabe auth login --with-token
                               Sign in with a personal API key read from stdin
  shirabe auth status          Show the account you are signed in to
  shirabe auth logout          Sign out
  shirabe skill                Print the agent skill
  shirabe skill install        Install the agent skill for Claude Code, Codex and other agents

Flags:
  --json                       Print the API's JSON instead of text
  --lang <codes>               Definition languages in order, such as es,en (default en)
  --limit <n>                  search: words per match, 1 to 50 (default 5)
  -h, --help                   Show this help
  -v, --version                Print the version

search works without an account. kanji and parse need one: run \`shirabe auth login\`.
search and parse read stdin when given no text, one line per text.

Environment:
  SHIRABE_TOKEN                A personal API key, used instead of the saved sign-in
  SHIRABE_URL                  The Shirabe server (default ${DEFAULT_SERVER})

Docs: ${DEFAULT_SERVER}/docs
`;

const OPTIONS = {
  json: { type: "boolean" },
  lang: { type: "string" },
  limit: { type: "string" },
  "with-token": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} satisfies ParseArgsConfig["options"];

type Flags = { [K in keyof typeof OPTIONS]?: (typeof OPTIONS)[K]["type"] extends "boolean" ? boolean : string };

export async function run(host: Host): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: host.args, options: OPTIONS, allowPositionals: true });
    const flags = values as Flags;
    const [command, ...rest] = positionals;

    if (flags.version) return print(host, `shirabe ${VERSION}\n`);
    if (flags.help || !command || command === "help") return print(host, USAGE);

    const shirabe = new Shirabe({
      server: host.env.SHIRABE_URL || DEFAULT_SERVER,
      store: new CredentialStore(configDir(host)),
      envToken: host.env.SHIRABE_TOKEN || undefined,
      fetch: host.fetch,
      userAgent: `shirabe-cli/${VERSION}`,
      now: host.now,
      sleep: host.sleep,
    });
    const display: Display = { server: shirabe.server, languages: languages(flags.lang) };

    switch (command) {
      case "search": {
        const query = await textArgument(host, rest, "search needs a query, such as `shirabe search 食べる`.");
        const results = await shirabe.search(searchRequest(query, flags));
        return print(host, flags.json ? json(results) : formatSearch(results, display));
      }
      case "kanji": {
        const [character, ...extra] = rest;
        if (!character || extra.length) throw new UsageError("kanji takes one character, such as `shirabe kanji 食`.");
        const kanji = await shirabe.kanji(character);
        return print(host, flags.json ? json(kanji) : formatKanji(kanji, display));
      }
      case "parse": {
        const text = await textArgument(host, rest, "parse needs Japanese text, such as `shirabe parse 猫が魚を食べた`.");
        const texts = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const parse = await shirabe.parse(texts);
        return print(host, flags.json ? json(parse) : formatParse(parse));
      }
      case "auth":
        return await auth(host, shirabe, rest, flags);
      case "skill":
        return await skill(host, rest);
      default:
        throw new UsageError(`Unknown command \`${command}\`. Run \`shirabe --help\`.`);
    }
  } catch (error) {
    return fail(host, error);
  }
}

async function auth(host: Host, shirabe: Shirabe, args: string[], flags: Flags): Promise<number> {
  const [action] = args;
  if (action === "login") {
    if (host.env.SHIRABE_TOKEN) throw new UsageError("SHIRABE_TOKEN is set, so a saved sign-in would not be used. Unset it first.");
    if (flags["with-token"]) {
      const token = (await host.stdin()).trim();
      if (!token) throw new UsageError("Pipe a personal API key to `shirabe auth login --with-token`.");
      const me = await shirabe.saveApiKey(token);
      host.err(`Signed in to ${shirabe.server} as ${me.user.displayName}.\n`);
      return 0;
    }

    const login = await shirabe.startDeviceLogin();
    host.err(`Open ${login.verification_uri} and enter the code ${login.user_code}\n`);
    if (host.interactive) host.open(login.verification_uri_complete ?? login.verification_uri);
    host.err("Waiting for you to approve the sign-in...\n");
    const credential = await shirabe.finishDeviceLogin(login);
    const me = await shirabe.me(credential);
    host.err(`Signed in to ${shirabe.server} as ${me.user.displayName}.\n`);
    return 0;
  }
  if (action === "status") {
    const credential = await shirabe.credential();
    if (!credential) {
      host.err(`Not signed in to ${shirabe.server}. search works without an account; run \`shirabe auth login\` for kanji and parse.\n`);
      return 1;
    }
    const me = await shirabe.me(credential);
    if (flags.json) return print(host, json(me));
    const via = host.env.SHIRABE_TOKEN ? "the API key in SHIRABE_TOKEN" : credential.kind === "api_key" ? "a saved API key" : "a browser sign-in";
    return print(host, `Signed in to ${shirabe.server} as ${me.user.displayName}, with ${via}.\n`);
  }
  if (action === "logout") {
    const saved = await shirabe.logout();
    host.err(saved ? `Signed out of ${shirabe.server}.\n` : `Not signed in to ${shirabe.server}.\n`);
    return 0;
  }
  throw new UsageError("auth takes login, status or logout.");
}

// Writes the skill where agents look for user skills: the shared ~/.agents
// folder, Claude Code and Codex.
async function skill(host: Host, args: string[]): Promise<number> {
  const [action] = args;
  if (!action) return print(host, SKILL);
  if (action !== "install") throw new UsageError("skill takes no argument, or install.");

  const codexHome = host.env.CODEX_HOME || join(host.home, ".codex");
  const folders = [join(host.home, ".agents", "skills"), join(host.home, ".claude", "skills"), join(codexHome, "skills")];
  for (const folder of folders) {
    const dir = join(folder, "shirabe");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), SKILL);
    host.out(`${join(dir, "SKILL.md")}\n`);
  }
  return 0;
}

function searchRequest(query: string, flags: Flags): SearchRequest {
  const request: SearchRequest = { query, limit: limit(flags.limit) };
  if (flags.lang) request.filters = { sources: [{ dictionary: "jmdict", languages: languages(flags.lang) as SearchSource["languages"] }] };
  return request;
}

function limit(value: string | undefined): number {
  if (value === undefined) return 5;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 50) throw new UsageError("--limit takes a whole number from 1 to 50.");
  return number;
}

function languages(value: string | undefined): string[] {
  if (!value) return ["en"];
  const codes = value.split(",").map((code) => code.trim().toLowerCase()).filter(Boolean);
  const unknown = codes.filter((code) => !LANGUAGES.includes(code));
  if (unknown.length || codes.length === 0) throw new UsageError(`--lang takes codes from ${LANGUAGES.join(", ")}.`);
  return [...new Set(codes)];
}

async function textArgument(host: Host, args: string[], missing: string): Promise<string> {
  const text = args.length ? args.join(" ") : host.interactive ? "" : await host.stdin();
  if (!text.trim()) throw new UsageError(missing);
  return text.trim();
}

function configDir(host: Host): string {
  if (host.env.SHIRABE_CONFIG_DIR) return host.env.SHIRABE_CONFIG_DIR;
  return join(host.env.XDG_CONFIG_HOME || join(host.home, ".config"), "shirabe");
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function print(host: Host, text: string): number {
  host.out(text);
  return 0;
}

function fail(host: Host, error: unknown): number {
  if (error instanceof UsageError || isParseArgsError(error)) {
    host.err(`shirabe: ${(error as Error).message}\n`);
    return 2;
  }
  const wait = error instanceof ApiError && error.retryAfter ? ` Try again in ${error.retryAfter} seconds.` : "";
  host.err(`shirabe: ${error instanceof Error ? error.message : String(error)}${wait}\n`);
  return 1;
}

function isParseArgsError(error: unknown): boolean {
  return error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS");
}
