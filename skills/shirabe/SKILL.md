---
name: shirabe
description: Look up Japanese words and kanji, and split Japanese text into words, with the Shirabe dictionary CLI. Use when the user asks what Japanese text means, how a word or kanji is read, for a kanji's readings, meanings or JLPT level, how a sentence breaks into words, or which dictionary form a conjugated verb comes from.
---

# Shirabe CLI

`shirabe` searches the Shirabe Japanese dictionary: JMdict, JMnedict and KANJIDIC2, with pitch accent,
JLPT levels and example sentences. Text output is ready to quote to the user and ends each word with a
link to its page on shirabe.org. Add `--json` when you need fields; it prints the API's response.

## Commands

```sh
shirabe search 食べる              # Japanese, kana, romaji (taberu) or English (eat)
shirabe search 猫が魚を食べた      # a sentence: one block per word it contains
shirabe search "eat #jlpt:n5"      # inline filters, as on the website
shirabe search 食べる --lang es,en --limit 3
shirabe kanji 食                   # meanings, on and kun readings, strokes, grade, JLPT, Kanken
shirabe parse 猫が魚を食べました    # one word per line: reading, dictionary form, part of speech, inflection
shirabe auth status                # exits 0 when signed in
```

`search` and `parse` read stdin when given no text, one text per line.

Search filters: `#jlpt:n5` (or a range `n5-n3`), `#pos:v1` (part of speech, lists like `v1,v5k`),
`#freq:<2000`, `#is:common`. `--lang` picks definition languages in order from ja, en, es, fr, de, nl,
ru, sv, hu and sl. `--limit` takes 1 to 50 words per match; the default is 5.

## Accounts

`search` works without an account, at 30 requests a minute per address. `kanji` and `parse` need one.
When a command says it needs a Shirabe account, ask the user to run `shirabe auth login`, which waits
for them to approve the sign-in in a browser, or to set `SHIRABE_TOKEN` to a personal API key from
Account settings > Access on shirabe.org. Don't run `shirabe auth login` yourself.

A message that says to try again in some seconds is a rate limit: wait that long before the next call.

## Other ways in

- MCP server: `https://shirabe.org/api/v1/mcp` (the `search_japanese_dictionary` tool).
- HTTP API and OpenAPI file: https://shirabe.org/docs
