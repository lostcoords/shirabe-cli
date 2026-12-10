import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, type Host } from "../src/cli.ts";

export const SERVER = "https://shirabe.test";

export interface Call {
  method: string;
  path: string;
  authorization: string | null;
  body: any;
}

type Handler = (call: Call) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;

// A Shirabe that answers from `routes`, keyed "METHOD /path", and records
// every request the CLI makes.
export class FakeShirabe {
  readonly calls: Call[] = [];
  readonly routes: Record<string, Handler> = {};

  on(route: string, handler: Handler): this {
    this.routes[route] = handler;
    return this;
  }

  fetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    const call: Call = {
      method: request.method,
      path: decodeURIComponent(url.pathname),
      authorization: request.headers.get("authorization"),
      body: text ? JSON.parse(text) : undefined,
    };
    this.calls.push(call);
    const answer = this.routes[`${call.method} ${call.path}`]?.(call) ?? { status: 404, body: { title: "Not found" } };
    return new Response(JSON.stringify(answer.body ?? {}), {
      status: answer.status ?? 200,
      headers: { "content-type": "application/json", ...answer.headers },
    });
  };

  called(route: string): Call[] {
    return this.calls.filter((call) => `${call.method} ${call.path}` === route);
  }
}

export interface Outcome {
  code: number;
  out: string;
  err: string;
}

export class Sandbox {
  readonly home: string;
  clock = Date.UTC(2026, 11, 11);
  slept: number[] = [];
  opened: string[] = [];

  private constructor(home: string) {
    this.home = home;
  }

  static async create(): Promise<Sandbox> {
    return new Sandbox(await mkdtemp(join(tmpdir(), "shirabe-cli-test-")));
  }

  get configDir(): string {
    return join(this.home, ".config", "shirabe");
  }

  async run(api: FakeShirabe, args: string[], options: { env?: Record<string, string>; stdin?: string; interactive?: boolean } = {}): Promise<Outcome> {
    let out = "";
    let err = "";
    const host: Host = {
      args,
      env: { SHIRABE_URL: SERVER, ...options.env },
      home: this.home,
      interactive: options.interactive ?? options.stdin === undefined,
      out: (text) => {
        out += text;
      },
      err: (text) => {
        err += text;
      },
      stdin: async () => options.stdin ?? "",
      fetch: api.fetch,
      open: (url) => {
        this.opened.push(url);
      },
      now: () => this.clock,
      sleep: async (ms) => {
        this.slept.push(ms);
        this.clock += ms;
      },
    };
    const code = await run(host);
    return { code, out, err };
  }

  async remove(): Promise<void> {
    await rm(this.home, { recursive: true, force: true });
  }
}

export const TABERU = {
  query: "食べる",
  segments: [
    {
      surface: "食べる",
      startOffset: 0,
      endOffset: 3,
      matches: [
        {
          id: "食べる-たべる",
          headword: "食べる",
          reading: "たべる",
          matchType: "writing",
          common: true,
          jlpt: "N5",
          entries: [
            {
              dictionary: "jmdict",
              dictionaryName: "JMdict",
              type: "word",
              sourceId: "1358280",
              senses: [
                {
                  position: 0,
                  definitions: [{ lang: "en", text: "to eat" }, { lang: "es", text: "comer" }],
                  tags: [
                    { category: "partOfSpeech", code: "v1", label: "Ichidan verb" },
                    { category: "partOfSpeech", code: "vt", label: "transitive verb" },
                  ],
                },
                {
                  position: 1,
                  definitions: [{ lang: "en", text: "to live on (e.g. a salary)" }, { lang: "en", text: "to live off" }],
                  tags: [
                    { category: "partOfSpeech", code: "v1", label: "Ichidan verb" },
                    { category: "partOfSpeech", code: "vt", label: "transitive verb" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

export const SHOKU = {
  kanji: {
    character: "食",
    strokes: 9,
    levels: { grade: 2, jlpt: "N5", kanken: "9" },
    frequencyRank: 328,
    meanings: [{ lang: "en", text: "eat" }, { lang: "en", text: "food" }, { lang: "es", text: "comer" }],
    readings: { on: ["ショク", "ジキ"], kun: ["く.う", "た.べる"], nanori: [] },
    classification: { radical: { number: 184, glyph: "⾷", strokes: 9, meaning: "food, to eat" }, components: ["食"] },
    lookalikes: ["飢"],
  },
};

export const NEKO = {
  sources: ["jmdict:en"],
  results: [
    {
      text: "猫が魚を食べました。",
      tokens: [
        { startOffset: 0, endOffset: 1, surface: "猫", lemma: "猫", reading: "ネコ", kind: "word", partOfSpeech: "noun" },
        { startOffset: 1, endOffset: 2, surface: "が", lemma: "が", reading: "ガ", kind: "function", partOfSpeech: "prt" },
        {
          startOffset: 4,
          endOffset: 9,
          surface: "食べました",
          lemma: "食べる",
          reading: "タベマシタ",
          kind: "inflected",
          partOfSpeech: "verb",
          inflection: { base: "食べる", forms: [{ code: "past-tense", label: "past" }, { code: "polite", label: "polite" }] },
        },
        { startOffset: 9, endOffset: 10, surface: "。", lemma: "。", reading: "。", kind: "symbol" },
      ],
    },
  ],
};

export const ME = { user: { name: "Lumi", displayName: "Lumi" }, credential: { kind: "api_key", scopes: [] } };

export function mcpAnswer(results: unknown) {
  return { body: { jsonrpc: "2.0", id: 1, result: { structuredContent: results, content: [{ type: "text", text: "Found" }] } } };
}
