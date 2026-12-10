import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

// A personal API key the user pasted, or the token pair `auth login` got
// through the device flow. Access tokens expire; the refresh token is
// single-use, so every refresh writes the new pair back.
export type Credential =
  | { kind: "api_key"; token: string }
  | { kind: "oauth"; accessToken: string; refreshToken: string | undefined; expiresAt: number };

// credentials.json holds one credential per server, so a sign-in to a test
// server never replaces the one for shirabe.org.
type Saved = Record<string, Credential>;

const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 100;
const LOCK_ATTEMPTS = 150;

export class CredentialStore {
  readonly path: string;
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
    this.path = join(dir, "credentials.json");
  }

  async read(server: string): Promise<Credential | undefined> {
    return (await this.#readAll())[server];
  }

  async write(server: string, credential: Credential | undefined): Promise<void> {
    const saved = await this.#readAll();
    if (credential) saved[server] = credential;
    else delete saved[server];

    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const temporary = `${this.path}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.path);
  }

  // Runs `work` while no other shirabe process holds the lock, so two commands
  // that both find an expired token do not both spend the one refresh token.
  async locked<T>(work: () => Promise<T>): Promise<T> {
    const lock = `${this.path}.lock`;
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    for (let attempt = 0; ; attempt++) {
      try {
        await mkdir(lock);
        break;
      } catch (error) {
        if (!isCode(error, "EEXIST") || attempt >= LOCK_ATTEMPTS) throw error;
        const held = await stat(lock).then((info) => Date.now() - info.mtimeMs, () => 0);
        if (held > LOCK_STALE_MS) await rm(lock, { recursive: true, force: true });
        else await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS));
      }
    }
    try {
      return await work();
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  }

  async #readAll(): Promise<Saved> {
    try {
      return JSON.parse(await readFile(this.path, "utf8")) as Saved;
    } catch (error) {
      if (isCode(error, "ENOENT")) return {};
      throw new Error(`${this.path} is not valid JSON. Delete it and sign in again.`);
    }
  }
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
