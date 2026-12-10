#!/usr/bin/env node
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { run } from "./cli.ts";

// A reader that closes the pipe early, such as `| head`, is not an error.
process.stdout.on("error", () => {});

process.exitCode = await run({
  args: process.argv.slice(2),
  env: process.env,
  home: homedir(),
  interactive: Boolean(process.stdin.isTTY),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  stdin: async () => {
    process.stdin.setEncoding("utf8");
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    return text;
  },
  fetch: globalThis.fetch,
  open: (url) => {
    const [command, ...args] = process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
    const child = spawn(command!, [...args, url], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  },
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
