import assert from "node:assert/strict";
import { readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { FakeShirabe, ME, Sandbox, SERVER, SHOKU } from "./support.ts";

let sandbox: Sandbox;
beforeEach(async () => {
  sandbox = await Sandbox.create();
});
afterEach(async () => {
  await sandbox.remove();
});

const HOUR = 3600;

async function saved(): Promise<Record<string, any>> {
  return JSON.parse(await readFile(join(sandbox.configDir, "credentials.json"), "utf8"));
}

async function save(credentials: Record<string, unknown>): Promise<void> {
  await mkdir(sandbox.configDir, { recursive: true });
  await writeFile(join(sandbox.configDir, "credentials.json"), JSON.stringify(credentials));
}

test("auth login runs the device flow, waits as told, and keeps the tokens private", async () => {
  const answers = [
    { status: 400, body: { error: "authorization_pending" } },
    { status: 400, body: { error: "slow_down" } },
    { body: { access_token: "shra_1", refresh_token: "shrr_1", token_type: "Bearer", expires_in: HOUR, scope: "user:dictionary:read" } },
  ];
  const api = new FakeShirabe()
    .on("POST /api/v1/oauth/device_authorization", () => ({
      body: {
        device_code: "device",
        user_code: "WDJB-MJHT",
        verification_uri: `${SERVER}/link`,
        verification_uri_complete: `${SERVER}/link?code=WDJB-MJHT`,
        expires_in: 600,
        interval: 5,
      },
    }))
    .on("POST /api/v1/oauth/token", () => answers.shift())
    .on("GET /api/v1/me", () => ({ body: ME }))
    .on("GET /api/v1/kanji/食", () => ({ body: SHOKU }));

  const login = await sandbox.run(api, ["auth", "login"]);

  assert.equal(login.code, 0);
  assert.deepEqual(api.called("POST /api/v1/oauth/device_authorization")[0]?.body, { client_id: "shirabe-cli", resource: `${SERVER}/api/v1` });
  assert.deepEqual(api.called("POST /api/v1/oauth/token")[0]?.body, {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: "device",
    client_id: "shirabe-cli",
    resource: `${SERVER}/api/v1`,
  });
  assert.match(login.err, /Open https:\/\/shirabe\.test\/link and enter the code WDJB-MJHT/);
  assert.match(login.err, /Signed in to https:\/\/shirabe\.test as Lumi\./);
  assert.deepEqual(sandbox.opened, [`${SERVER}/link?code=WDJB-MJHT`]);
  assert.deepEqual(sandbox.slept, [5000, 5000, 10000]);
  assert.equal(login.out, "");

  const file = join(sandbox.configDir, "credentials.json");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await saved())[SERVER].refreshToken, "shrr_1");

  const kanji = await sandbox.run(api, ["kanji", "食"]);
  assert.equal(kanji.code, 0);
  assert.equal(api.called("GET /api/v1/kanji/食")[0]?.authorization, "Bearer shra_1");
});

test("auth login gives up when the code expires", async () => {
  const api = new FakeShirabe()
    .on("POST /api/v1/oauth/device_authorization", () => ({
      body: { device_code: "d", user_code: "AAAA-BBBB", verification_uri: `${SERVER}/link`, expires_in: 10, interval: 5 },
    }))
    .on("POST /api/v1/oauth/token", () => ({ status: 400, body: { error: "authorization_pending" } }));

  const { code, err } = await sandbox.run(api, ["auth", "login"], { interactive: false });

  assert.equal(code, 1);
  assert.match(err, /The code expired before it was approved/);
  assert.deepEqual(sandbox.opened, []);
});

test("an expired sign-in is refreshed once, even when two commands find it at once", async () => {
  await save({ [SERVER]: { kind: "oauth", accessToken: "shra_old", refreshToken: "shrr_old", expiresAt: sandbox.clock - 1000 } });
  let issued = 0;
  const api = new FakeShirabe()
    .on("POST /api/v1/oauth/token", (call) => {
      if (call.body.refresh_token !== "shrr_old" || call.body.resource !== `${SERVER}/api/v1`) return { status: 400, body: { error: "invalid_grant" } };
      issued += 1;
      return { body: { access_token: "shra_new", refresh_token: "shrr_new", token_type: "Bearer", expires_in: HOUR, scope: "" } };
    })
    .on("GET /api/v1/kanji/食", () => ({ body: SHOKU }));

  const results = await Promise.all([sandbox.run(api, ["kanji", "食"]), sandbox.run(api, ["kanji", "食"])]);

  assert.deepEqual(results.map((result) => result.code), [0, 0]);
  assert.equal(issued, 1);
  assert.deepEqual(api.called("GET /api/v1/kanji/食").map((call) => call.authorization), ["Bearer shra_new", "Bearer shra_new"]);
  assert.equal((await saved())[SERVER].refreshToken, "shrr_new");
});

test("a refresh Shirabe refuses signs out and says to sign in again", async () => {
  await save({ [SERVER]: { kind: "oauth", accessToken: "shra_old", refreshToken: "shrr_old", expiresAt: sandbox.clock - 1000 } });
  const api = new FakeShirabe().on("POST /api/v1/oauth/token", () => ({ status: 400, body: { error: "invalid_grant" } }));

  const { code, err } = await sandbox.run(api, ["kanji", "食"]);

  assert.equal(code, 1);
  assert.match(err, /Your sign-in expired\. Run `shirabe auth login`/);
  assert.deepEqual(await saved(), {});
});

test("auth login --with-token checks the key and saves it", async () => {
  const api = new FakeShirabe().on("GET /api/v1/me", () => ({ body: ME }));

  const { code, err } = await sandbox.run(api, ["auth", "login", "--with-token"], { stdin: "shk_key\n" });

  assert.equal(code, 0);
  assert.equal(api.calls[0]?.authorization, "Bearer shk_key");
  assert.match(err, /as Lumi\./);
  assert.deepEqual((await saved())[SERVER], { kind: "api_key", token: "shk_key" });
});

test("auth login --with-token refuses a key Shirabe rejects", async () => {
  const api = new FakeShirabe().on("GET /api/v1/me", () => ({ status: 401, body: { title: "Invalid token." } }));

  const { code, err } = await sandbox.run(api, ["auth", "login", "--with-token"], { stdin: "shk_bad" });

  assert.equal(code, 1);
  assert.match(err, /Shirabe rejected that API key/);
  await assert.rejects(saved());
});

test("auth status exits 1 when signed out, and names the account when signed in", async () => {
  const api = new FakeShirabe().on("GET /api/v1/me", () => ({ body: ME }));

  const signedOut = await sandbox.run(api, ["auth", "status"]);
  assert.equal(signedOut.code, 1);
  assert.match(signedOut.err, /Not signed in to https:\/\/shirabe\.test/);

  const signedIn = await sandbox.run(api, ["auth", "status"], { env: { SHIRABE_TOKEN: "shk_env" } });
  assert.equal(signedIn.code, 0);
  assert.equal(signedIn.out, "Signed in to https://shirabe.test as Lumi, with the API key in SHIRABE_TOKEN.\n");
});

test("auth logout revokes a browser sign-in and only forgets an API key", async () => {
  const api = new FakeShirabe().on("POST /api/v1/oauth/revoke", () => ({ body: {} }));

  await save({ [SERVER]: { kind: "oauth", accessToken: "shra", refreshToken: "shrr", expiresAt: sandbox.clock + 1e6 }, "https://other.test": { kind: "api_key", token: "k" } });
  assert.equal((await sandbox.run(api, ["auth", "logout"])).code, 0);
  assert.deepEqual(api.called("POST /api/v1/oauth/revoke")[0]?.body, { token: "shrr", client_id: "shirabe-cli" });
  assert.deepEqual(Object.keys(await saved()), ["https://other.test"]);

  await save({ [SERVER]: { kind: "api_key", token: "shk" } });
  assert.equal((await sandbox.run(api, ["auth", "logout"])).code, 0);
  assert.equal(api.called("POST /api/v1/oauth/revoke").length, 1);
  assert.deepEqual(await saved(), {});
});

test("a rejected SHIRABE_TOKEN is named", async () => {
  const api = new FakeShirabe().on("GET /api/v1/kanji/食", () => ({ status: 401, body: { title: "Invalid token." } }));

  const { code, err } = await sandbox.run(api, ["kanji", "食"], { env: { SHIRABE_TOKEN: "shk_bad" } });

  assert.equal(code, 1);
  assert.match(err, /Shirabe rejected SHIRABE_TOKEN/);
});
