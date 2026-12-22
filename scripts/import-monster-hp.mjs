/**
 * D157: offline import of the hit points tibiopedia.pl does not know, from TibiaWiki creature infoboxes (`hp`).
 *
 * Usage: npm run import:monster-hp [-- --refresh]
 *
 * Source (cached in scripts/.cache/monster-hp/, see THIRD_PARTY_NOTICES.md): TibiaWiki through the MediaWiki API.
 * Fills `hitpoints` in src/data/monsters.json only where it is missing, with the wiki page in `hitpointsSourceUrl`.
 * Only a single exact number counts: unknown, estimated or ranged values are never turned into a guess.
 * Prints how well the wiki agrees with the known values and writes the monsters still without HP, with the reason,
 * to docs/modules/monsters-without-hp.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts', '.cache', 'monster-hp');
const OUT = join(ROOT, 'src', 'data', 'monsters.json');
const REPORT = join(ROOT, 'docs', 'modules', 'monsters-without-hp.md');
const API = 'https://tibia.fandom.com/api.php';
const WIKI = 'https://tibia.fandom.com/wiki/';
const UA = 'wheel-optimizer-research';
/** The same creature under another title on the wiki (tibiopedia.pl name -> wiki title). */
const TITLES = {
  "Bonelord's Phylactery": "Bonelords's Phylactery",
  'Frost Flower Asura (True)': 'True Frost Flower Asura',
  'Midnight Asura (True)': 'True Midnight Asura',
  'Primal Pack Beast (Horn)': 'Primal Pack Beast (Gore Horn)',
  'Primal Pack Beast (Prehemoth)': 'Primal Pack Beast (Hulking Prehemoth)',
  'Primal Pack Beast (Ripptor)': 'Primal Pack Beast (Noxious Ripptor)',
  'Primal Pack Beast (Stalk)': 'Primal Pack Beast (Stalking Stalk)',
  'Primal Pack Beast (Tortoise)': 'Primal Pack Beast (Emerald Tortoise)',
};
const refresh = process.argv.includes('--refresh');

async function batch(titles, k) {
  const file = join(CACHE, `batch-${k}.json`);
  if (!refresh && existsSync(file)) {
    const cached = JSON.parse(readFileSync(file, 'utf8'));
    if (cached.titles.join('|') === titles.join('|')) return cached.response;
  }
  const url = `${API}?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&redirects=1&titles=${encodeURIComponent(titles.join('|'))}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`batch ${k}: HTTP ${res.status}`);
  const response = await res.json();
  if (!response.query?.pages) throw new Error(`batch ${k}: no pages in the response`);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, JSON.stringify({ titles, response }));
  await new Promise((r) => setTimeout(r, 1000));
  return response;
}

/** Raw `hp` field of a creature infobox; null when the page has no such infobox or field. */
function hpField(text) {
  if (!/\{\{\s*Infobox[ _]Creature/i.test(text)) return null;
  return text.match(/^[ \t]*\|[ \t]*hp[ \t]*=[ \t]*(.*)$/im)?.[1].trim() ?? null;
}

/** An exact positive integer ("4500", "4,500"); anything else is not a known value. */
function exactHp(raw) {
  if (!raw || !/^(\d+|\d{1,3}(,\d{3})+)$/.test(raw)) return null;
  return Number(raw.replace(/,/g, '')) || null;
}

const monsters = JSON.parse(readFileSync(OUT, 'utf8'));
// Values of an earlier run are read again, so a corrected wiki value replaces them.
for (const m of monsters) {
  if (!m.hitpointsSourceUrl) continue;
  delete m.hitpoints;
  delete m.hitpointsSourceUrl;
}

const known = new Set(monsters.map((m) => m.name.toLowerCase()));
const wiki = new Map();
for (let i = 0, k = 0; i < monsters.length; i += 50, k++) {
  const names = monsters.slice(i, i + 50).map((m) => TITLES[m.name] ?? m.name);
  const { query } = await batch(names, k);
  const step = new Map([...(query.normalized ?? []), ...(query.redirects ?? [])].map((r) => [r.from, r.to]));
  const byTitle = new Map(Object.values(query.pages).map((p) => [p.title, p.revisions?.[0]?.slots?.main?.['*']]));
  for (const { name } of monsters.slice(i, i + 50)) {
    const asked = TITLES[name] ?? name;
    let title = asked;
    for (let hops = 0; step.has(title) && hops < 5; hops++) title = step.get(title);
    // A redirect to another monster of the dataset is not a source for this one.
    if (title.toLowerCase() !== asked.toLowerCase() && known.has(title.toLowerCase())) continue;
    if (byTitle.get(title)) wiki.set(name, { title, raw: hpField(byTitle.get(title)) });
  }
}

const check = { compared: 0, equal: 0 };
const differ = [];
const redirected = [];
const missing = [];
let filled = 0;
for (const [i, m] of monsters.entries()) {
  const page = wiki.get(m.name);
  const hp = exactHp(page?.raw);
  if (m.hitpoints !== undefined) {
    if (!hp) continue;
    check.compared++;
    if (hp === m.hitpoints) check.equal++;
    else differ.push(`${m.name}: ${m.hitpoints} / wiki ${hp}`);
    continue;
  }
  if (!hp) {
    missing.push([m.name, !page ? 'no wiki page' : page.raw === null ? 'wiki page has no HP field' : !page.raw || /^[?\s-]+$/.test(page.raw) ? 'HP unknown on the wiki' : `no exact HP on the wiki (\`${page.raw.replace(/[`|]/g, ' ')}\`)`]);
    continue;
  }
  if (page.title.toLowerCase() !== m.name.toLowerCase()) redirected.push(`${m.name} -> ${page.title}: ${hp}`);
  filled++;
  const { id, name, ...rest } = m;
  monsters[i] = { id, name, hitpoints: hp, hitpointsSourceUrl: WIKI + encodeURIComponent(page.title.replace(/ /g, '_')).replace(/'/g, '%27'), ...rest };
}

writeFileSync(OUT, JSON.stringify(monsters, null, 2) + '\n');
writeFileSync(REPORT, `# Monsters without hit points

Generated by \`npm run import:monster-hp\`. ${missing.length} of ${monsters.length} monsters have no exact hit points on tibiopedia.pl or TibiaWiki.

| Monster | Reason |
|---------|--------|
${missing.map((r) => `| ${r.join(' | ')} |`).join('\n')}
`);
console.log({ filled, missing: missing.length, ...check });
console.log(`Pages under another title:\n  ${redirected.join('\n  ')}`);
console.log(`Known values that differ (kept):\n  ${differ.join('\n  ')}`);
