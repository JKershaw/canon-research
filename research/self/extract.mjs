// node extract.mjs RESPONSE.md OUT_FILE NEEDLE   writes the one fenced block containing NEEDLE, verbatim
import fs from 'node:fs'; const [src, out, needle] = process.argv.slice(2);
const m = [...fs.readFileSync(src, 'utf8').matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map((x) => x[1]).filter((x) => x.includes(needle));
if (m.length !== 1) throw Error(`${m.length} matching blocks`); fs.writeFileSync(out, m[0]);
