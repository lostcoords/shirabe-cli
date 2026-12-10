import {
  createShirabeClient,
  type KanjiResponse,
  type Me,
  type OauthDeviceAuthorization,
  type OauthTokenResponse,
  type Parse,
  type SearchRequest,
  type SearchResults,
  type ShirabeClient,
} from "@shirabe-org/api";
import type { Credential, CredentialStore } from "./credentials.ts";

// The first-party OAuth client Shirabe registers for this CLI.
export const CLIENT_ID = "shirabe-cli";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const REFRESH_MARGIN_MS = 60_000;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly retryAfter: number | undefined;

  constructor(message: string, status: number, code?: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export class SignInRequired extends Error {}

export interface ShirabeOptions {
  server: string;
  store: CredentialStore;
  envToken: string | undefined;
  fetch: typeof fetch;
  userAgent: string;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export type DeviceLogin = OauthDeviceAuthorization;

export class Shirabe {
  readonly server: string;
  readonly #options: ShirabeOptions;

  constructor(options: ShirabeOptions) {
    this.#options = options;
    this.server = options.server.replace(/\/+$/, "");
  }

  // Search is the one call that needs no account: without a credential it goes
  // through the MCP server's search tool, which takes the same request and
  // returns the same results as POST /api/v1/search.
  async search(request: SearchRequest): Promise<SearchResults> {
    const credential = await this.credential();
    if (!credential) return this.#searchAnonymously(request);
    return this.#call(credential, (client) => client.search(request));
  }

  async kanji(character: string): Promise<KanjiResponse> {
    return this.#call(await this.#required(), (client) => client.getKanji({ path: { character } }));
  }

  // Without `Prefer: respond-async` the parse comes back whole, never as a
  // queued operation.
  async parse(texts: string[]): Promise<Parse> {
    const parse = await this.#call(await this.#required(), (client) => client.parse({ texts }));
    if (!("results" in parse)) throw new ApiError("Shirabe queued the parse instead of answering it.", 202);
    return parse;
  }

  async me(credential?: Credential): Promise<Me> {
    return this.#call(credential ?? (await this.#required()), (client) => client.getMe());
  }

  // SHIRABE_TOKEN wins over the saved sign-in. An OAuth token close to expiry
  // is refreshed first, under the store's lock.
  async credential(): Promise<Credential | undefined> {
    const { envToken, store } = this.#options;
    if (envToken) return { kind: "api_key", token: envToken };

    const saved = await store.read(this.server);
    if (!saved || !this.#expiring(saved)) return saved;

    return store.locked(async () => {
      const current = await store.read(this.server);
      if (!current || !this.#expiring(current)) return current;
      return this.#refresh(current);
    });
  }

  async startDeviceLogin(): Promise<DeviceLogin> {
    return unwrap(await this.#client().oauthDeviceAuthorization({ client_id: CLIENT_ID, resource: this.#resource }));
  }

  // Polls the token endpoint at the interval the server asks for until the user
  // approves the code in a browser, denies it, or it expires (RFC 8628 §3.5).
  async finishDeviceLogin(login: DeviceLogin): Promise<Credential> {
    const { now, sleep } = this.#options;
    const deadline = now() + login.expires_in * 1000;
    let interval = login.interval;

    while (now() < deadline) {
      await sleep(interval * 1000);
      const { data, error, response } = await this.#client().oauthToken({
        grant_type: DEVICE_GRANT,
        device_code: login.device_code,
        client_id: CLIENT_ID,
        resource: this.#resource,
      });
      if (data && response?.ok) {
        const credential = this.#oauthCredential(data);
        await this.#options.store.write(this.server, credential);
        return credential;
      }

      const code = oauthErrorCode(error);
      if (code === "authorization_pending") continue;
      if (code === "slow_down") {
        interval += 5;
        continue;
      }
      if (code === "access_denied") throw new Error("The sign-in was denied in the browser.");
      if (code === "expired_token") break;
      unwrap({ data: undefined, error, response });
    }
    throw new Error("The code expired before it was approved. Run `shirabe auth login` again.");
  }

  async saveApiKey(token: string): Promise<Me> {
    const credential: Credential = { kind: "api_key", token };
    const me = await this.me(credential).catch((error: unknown) => {
      throw error instanceof SignInRequired ? new SignInRequired("Shirabe rejected that API key. Copy it again from Account settings > Access.") : error;
    });
    await this.#options.store.write(this.server, credential);
    return me;
  }

  // Revokes a sign-in the CLI made. A saved API key is only forgotten: it is
  // the user's key, and they may use it elsewhere.
  async logout(): Promise<Credential | undefined> {
    const { store } = this.#options;
    const saved = await store.read(this.server);
    if (saved?.kind === "oauth") {
      await this.#client().oauthRevoke({ token: saved.refreshToken ?? saved.accessToken, client_id: CLIENT_ID });
    }
    await store.write(this.server, undefined);
    return saved;
  }

  // The protected resource a sign-in is for: every request of the grant names it.
  get #resource(): string {
    return `${this.server}/api/v1`;
  }

  async #required(): Promise<Credential> {
    const credential = await this.credential();
    if (!credential) throw new SignInRequired("This command needs a Shirabe account. Run `shirabe auth login`, or set SHIRABE_TOKEN to a personal API key.");
    return credential;
  }

  #expiring(credential: Credential): boolean {
    return credential.kind === "oauth" && credential.expiresAt - REFRESH_MARGIN_MS <= this.#options.now();
  }

  async #refresh(credential: Credential): Promise<Credential | undefined> {
    if (credential.kind !== "oauth" || !credential.refreshToken) return expired();

    const { data, response } = await this.#client().oauthToken({
      grant_type: "refresh_token",
      refresh_token: credential.refreshToken,
      client_id: CLIENT_ID,
      resource: this.#resource,
    });
    if (!response) throw unreachable();
    if (data && response.ok) {
      const refreshed = this.#oauthCredential(data, credential.refreshToken);
      await this.#options.store.write(this.server, refreshed);
      return refreshed;
    }
    if (response.status === 400 || response.status === 401) {
      await this.#options.store.write(this.server, undefined);
      return expired();
    }
    throw new ApiError(`Shirabe could not refresh your sign-in (HTTP ${response.status}).`, response.status);
  }

  #oauthCredential(tokens: OauthTokenResponse, previousRefresh?: string): Credential {
    return {
      kind: "oauth",
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? previousRefresh,
      expiresAt: this.#options.now() + tokens.expires_in * 1000,
    };
  }

  async #call<T>(credential: Credential, request: (client: ShirabeClient) => Promise<Result<T>>): Promise<T> {
    const token = credential.kind === "oauth" ? credential.accessToken : credential.token;
    const result = await request(this.#client(token));
    if (result.response?.status === 401) {
      throw new SignInRequired(this.#options.envToken
        ? "Shirabe rejected SHIRABE_TOKEN. Check the key under Account settings > Access."
        : "Your sign-in is no longer valid. Run `shirabe auth login`.");
    }
    return unwrap(result);
  }

  async #searchAnonymously(request: SearchRequest): Promise<SearchResults> {
    const response = await this.#options.fetch(`${this.server}/api/v1/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "User-Agent": this.#options.userAgent,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_japanese_dictionary", arguments: request },
      }),
    }).catch(() => {
      throw unreachable();
    });
    const body = await response.json().catch(() => undefined) as McpResponse | undefined;
    if (!response.ok) throw apiError(response, body);
    if (body?.error) throw new ApiError(body.error.message, response.status);
    if (!body?.result || body.result.isError || !body.result.structuredContent) {
      throw new ApiError(body?.result?.content?.[0]?.text ?? "Shirabe could not complete the search.", response.status);
    }
    return body.result.structuredContent;
  }

  #client(token?: string): ShirabeClient {
    return createShirabeClient({
      baseUrl: this.server,
      accessToken: token,
      fetch: this.#options.fetch,
      headers: { "User-Agent": this.#options.userAgent },
    });
  }
}

interface Result<T> {
  data?: T;
  error?: unknown;
  response?: Response;
}

function unwrap<T>({ data, error, response }: Result<T>): T {
  if (!response) throw unreachable();
  if (response.ok && data !== undefined) return data;
  throw apiError(response, error);
}

interface McpResponse {
  error?: { message: string };
  result?: {
    isError?: boolean;
    structuredContent?: SearchResults;
    content?: { type: string; text?: string }[];
  };
}

function unreachable(): ApiError {
  return new ApiError("Could not reach Shirabe. Check your connection.", 0);
}

function expired(): never {
  throw new SignInRequired("Your sign-in expired. Run `shirabe auth login`.");
}

function oauthErrorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "error" in error && typeof error.error === "string" ? error.error : undefined;
}

// Shirabe answers errors as RFC 9457 problem details, and OAuth endpoints as
// RFC 6749 error objects.
function apiError(response: Response, body: unknown): ApiError {
  const problem = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof problem[key] === "string" ? problem[key] : undefined);
  const retryAfter = Number(response.headers.get("Retry-After")) || undefined;
  const message = [text("title"), text("detail") ?? text("error_description")].filter(Boolean).join(" ")
    || text("error")
    || `Shirabe answered HTTP ${response.status}.`;
  return new ApiError(message, response.status, text("code") ?? text("error"), retryAfter);
}
