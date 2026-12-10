import type { Definition, KanjiResponse, Parse, SearchResults, Sense, WordCard } from "@shirabe-org/api";

// Plain text for a person or an agent to read: one block per word, its senses
// numbered, and a link to the word's page on the site.

export interface Display {
  server: string;
  // Definition languages in preference order; the first one a sense has wins.
  languages: string[];
}

export function formatSearch(results: SearchResults, display: Display): string {
  const segments = results.segments.filter((segment) => segment.matches.length > 0);
  if (segments.length === 0) return `No matches for ${results.query}.\n`;

  const headed = segments.length > 1;
  return segments
    .map((segment) => {
      const words = segment.matches.map((word) => formatWord(word, display)).join("\n");
      return headed ? `## ${segment.surface}\n\n${words}` : words;
    })
    .join("\n");
}

function formatWord(word: WordCard, display: Display): string {
  const reading = word.reading && word.reading !== word.headword ? `【${word.reading}】` : "";
  const badges = [word.common ? "common" : undefined, word.jlpt ? `JLPT ${word.jlpt}` : undefined].filter(Boolean);
  const lines = [`${word.headword}${reading}${badges.length ? `  ${badges.join(" · ")}` : ""}`];

  const entries = word.entries ?? [];
  for (const entry of entries) {
    if (entries.length > 1) lines.push(`  ${entry.dictionaryName ?? entry.dictionary}`);
    let previousTags = "";
    entry.senses.forEach((sense, index) => {
      const definitions = pickDefinitions(sense.definitions, display.languages);
      if (definitions.length === 0) return;
      const tags = senseTags(sense);
      if (tags && tags !== previousTags) lines.push(`    ${tags}`);
      previousTags = tags;
      lines.push(`  ${index + 1}. ${definitions.map((definition) => definition.text).join("; ")}`);
    });
  }

  lines.push(`  ${pageUrl(display, "word", word.id)}`);
  return `${lines.join("\n")}\n`;
}

export function formatKanji({ kanji }: KanjiResponse, display: Display): string {
  const meanings = pickDefinitions(kanji.meanings, display.languages).map((meaning) => meaning.text);
  const levels = kanji.levels as { grade?: number | null; jlpt?: string | null; kanken?: string | null };
  const readings = kanji.readings as { on?: string[]; kun?: string[]; nanori?: string[] };
  const radical = (kanji.classification as { radical?: { number: number; glyph: string; meaning?: string | null } | null }).radical;
  const facts = [
    kanji.strokes ? `${kanji.strokes} strokes` : undefined,
    levels.grade ? `grade ${levels.grade}` : undefined,
    levels.jlpt ? `JLPT ${levels.jlpt}` : undefined,
    levels.kanken ? `Kanken ${levels.kanken}` : undefined,
    kanji.frequencyRank ? `frequency #${kanji.frequencyRank}` : undefined,
  ].filter(Boolean);

  const lines = [`${kanji.character}  ${meanings.join(", ")}`];
  if (facts.length) lines.push(`  ${facts.join(" · ")}`);
  if (readings.on?.length) lines.push(`  On: ${readings.on.join(", ")}`);
  if (readings.kun?.length) lines.push(`  Kun: ${readings.kun.join(", ")}`);
  if (readings.nanori?.length) lines.push(`  Names: ${readings.nanori.join(", ")}`);
  if (radical) lines.push(`  Radical: ${radical.glyph} (${[radical.number, radical.meaning].filter(Boolean).join(", ")})`);
  lines.push(`  ${pageUrl(display, "kanji", kanji.character)}`);
  return `${lines.join("\n")}\n`;
}

// One line per token: the surface, its reading, the dictionary form an
// inflected word comes from, and what kind of word it is.
export function formatParse(parse: Parse): string {
  return parse.results
    .map((result) =>
      result.tokens
        .filter((token) => token.kind !== "symbol")
        .map((token) => {
          const reading = token.reading ? hiragana(token.reading) : "";
          const parts = [token.surface];
          if (reading && reading !== hiragana(token.surface)) parts.push(`(${reading})`);
          if (token.lemma && token.lemma !== token.surface) parts.push(`→ ${token.lemma}`);
          const forms = (token.inflection as { forms?: { label: string }[] } | undefined)?.forms?.map((form) => form.label) ?? [];
          const kind = [token.partOfSpeech, ...forms].filter(Boolean).join(", ");
          if (kind) parts.push(` ${kind}`);
          return parts.join(" ");
        })
        .join("\n"))
    .join("\n\n")
    .concat("\n");
}

function pickDefinitions(definitions: Definition[], languages: string[]): Definition[] {
  for (const language of languages) {
    const matching = definitions.filter((definition) => definition.lang === language);
    if (matching.length) return matching;
  }
  const first = definitions[0]?.lang;
  return definitions.filter((definition) => definition.lang === first);
}

function senseTags(sense: Sense): string {
  return sense.tags
    .filter((tag) => tag.category === "partOfSpeech" || tag.category === "misc")
    .map((tag) => tag.label ?? tag.code)
    .join(", ");
}

function pageUrl({ server, languages }: Display, kind: "word" | "kanji", id: string): string {
  const locale = languages[0] === "es" ? "es" : "en";
  // Japanese stays readable in the link; only what would end the path is escaped.
  return `${server}/${locale}/${kind}/${id.replace(/[\s%/?#]/g, encodeURIComponent)}`;
}

// UniDic gives readings in katakana; a learner reads them in hiragana.
function hiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60));
}
