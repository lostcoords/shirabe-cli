# Shirabe CLI

`shirabe` looks up Japanese in the [Shirabe](https://shirabe.org) dictionary from a terminal or a coding
agent: words by writing, reading, romaji or English meaning; kanji with their readings and levels; and
Japanese text split into words with their dictionary forms.

```console
$ shirabe search 食べる
食べる【たべる】  common · JLPT N5
    Ichidan verb, transitive verb
  1. to eat
  2. to live on (e.g. a salary); to live off; to subsist on
  https://shirabe.org/en/word/食べる-たべる

$ shirabe parse 猫が魚を食べました
猫 (ねこ)  noun
が  prt
魚 (さかな)  noun
を  prt
食べました (たべました) → 食べる  verb, past, polite
```

## Install

Homebrew (macOS and Linux):

```sh
brew install lostcoords/tap/shirabe
```

npm (Node 22.18 or newer, any platform):

```sh
npm install --global @shirabe-org/cli
npx @shirabe-org/cli search 食べる
```

Or download the archive for your platform from the
[latest release](https://github.com/lostcoords/shirabe-cli/releases/latest) and check it against
`SHA256SUMS`. The Linux binaries need glibc 2.28 or newer.

## Commands

| Command | What it prints |
| --- | --- |
| `shirabe search <query>` | Matching words. A sentence prints a block for each word in it. |
| `shirabe kanji <character>` | Meanings, on and kun readings, strokes, grade, JLPT and Kanken levels. |
| `shirabe parse <text>` | One word per line: reading, dictionary form, part of speech, inflection. |
| `shirabe auth login` | Signs in through the browser. `--with-token` reads a personal API key from stdin. |
| `shirabe auth status` | The account you are signed in to. Exits 1 when signed out. |
| `shirabe auth logout` | Signs out, and revokes the browser sign-in. |
| `shirabe skill [install]` | Prints the agent skill, or installs it for Claude Code, Codex and `~/.agents`. |

`search` and `parse` read stdin when given no text, one text per line.

| Flag | Meaning |
| --- | --- |
| `--json` | Print the API's JSON response instead of text. |
| `--lang es,en` | Definition languages in order: ja, en, es, fr, de, nl, ru, sv, hu or sl. Default en. |
| `--limit <n>` | `search`: words per match, 1 to 50. Default 5. |

Search accepts the website's inline filters: `shirabe search "eat #jlpt:n5"`, `#pos:v1`, `#freq:<2000`,
`#is:common`.

## Accounts

`search` needs no account: it allows 30 requests a minute per IP address. `kanji` and `parse` need a
Shirabe account. `shirabe auth login` shows a code to approve at shirabe.org/link and saves the sign-in
to `~/.config/shirabe/credentials.json` (mode 600). The token refreshes itself.

For CI or a shared machine, set `SHIRABE_TOKEN` to a personal API key from Account settings > Access
instead. `SHIRABE_URL` points the CLI at another Shirabe server.

## Agents

`shirabe skill install` writes the skill to `~/.agents/skills/shirabe`, `~/.claude/skills/shirabe` and
`$CODEX_HOME/skills/shirabe`. Shirabe also runs an MCP server at `https://shirabe.org/api/v1/mcp`; see
the [API docs](https://shirabe.org/docs).

## Development

The CLI is TypeScript that runs on Node and on [kvik](https://github.com/lostcoords/kvik), which
compiles it into the single binary of each release. `.kvik-revision` pins the kvik commit that CI builds.

```sh
npm install
npm run check        # types, then the tests on Node and on kvik
npm run compile      # bin/shirabe
npm run skill        # after editing skills/shirabe/SKILL.md
```

A release is a tag `v<version>` that matches `package.json`. CI builds and publishes the binaries,
the [tap](https://github.com/lostcoords/homebrew-tap) picks the release up within 15 minutes through
`scripts/homebrew-formula.sh`, and `npm publish` puts it on npm.

## License

MIT
