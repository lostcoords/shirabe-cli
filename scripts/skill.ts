// Writes src/skill.gen.ts from skills/shirabe/SKILL.md, so the skill is part of
// the program on Node and in the compiled binary alike. Run `npm run skill`.
import { readFile, writeFile } from "node:fs/promises";

const skill = await readFile(new URL("../skills/shirabe/SKILL.md", import.meta.url), "utf8");
await writeFile(
  new URL("../src/skill.gen.ts", import.meta.url),
  `// Generated from skills/shirabe/SKILL.md by \`npm run skill\`.\nexport const SKILL = ${JSON.stringify(skill)};\n`,
);
