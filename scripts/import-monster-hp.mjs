/**
 * D157: offline import of monster hit points from two wikis, on top of tibiopedia.pl.
 *
 * Usage: npm run import:monster-hp [-- --refresh]
 *
 * Sources (cached in scripts/.cache/monster-hp/, see THIRD_PARTY_NOTICES.md): the `hp` field of the creature infoboxes
 * of TibiaWiki (EN) and TibiaWiki BR through the MediaWiki API. In src/data/monsters.json this
 * - fills missing `hitpoints` from TibiaWiki, else from TibiaWiki BR,
 * - replaces a tibiopedia.pl value only when both wikis agree on another one,
 * and stores the wiki page in `hitpointsSourceUrl`.
 * Only a single exact number counts: unknown, estimated or ranged values are never turned into a guess.
 * Writes the monsters still without HP, and those that rest on TibiaWiki BR alone, to docs/modules/monster-hp.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts', '.cache', 'monster-hp');
const OUT = join(ROOT, 'src', 'data', 'monsters.json');
const REPORT = join(ROOT, 'docs', 'modules', 'monster-hp.md');
const EN = { key: 'en', api: 'https://tibia.fandom.com/api.php', page: 'https://tibia.fandom.com/wiki/', infobox: /\{\{\s*Infobox[ _]Creature/i };
const BR = { key: 'br', api: 'https://www.tibiawiki.com.br/api.php', page: 'https://www.tibiawiki.com.br/wiki/', infobox: /\{\{\s*Infobox[ _]Criatura/i };
const UA = 'wheel-optimizer-research';
/** The same creature under another title on TibiaWiki EN (tibiopedia.pl name -> wiki title). */
EN.titles = {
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

async function batch(site, titles, k) {
  const file = join(CACHE, `${site.key}-${k}.json`);
  if (!refresh && existsSync(file)) {
    const cached = JSON.parse(readFileSync(file, 'utf8'));
    if (cached.titles.join('|') === titles.join('|')) return cached.response;
  }
  const url = `${site.api}?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&redirects=1&titles=${encodeURIComponent(titles.join('|'))}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${site.key} batch ${k}: HTTP ${res.status}`);
  const response = await res.json();
  if (!response.query?.pages) throw new Error(`${site.key} batch ${k}: no pages in the response`);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, JSON.stringify({ titles, response }));
  await new Promise((r) => setTimeout(r, 1000));
  return response;
}

/** Raw `hp` field of a creature infobox; null when the page has no such infobox or field. */
function hpField(site, text) {
  if (!site.infobox.test(text)) return null;
  return text.match(/^[ \t]*\|[ \t]*hp[ \t]*=[ \t]*(.*)$/im)?.[1].trim() ?? null;
}

/** An exact positive integer ("4500", "4,500", "4.500"); anything else is not a known value. */
function exactHp(raw) {
  if (!raw || !/^(\d+|\d{1,3}([.,]\d{3})+)$/.test(raw)) return null;
  return Number(raw.replace(/[.,]/g, '')) || null;
}

const monsters = JSON.parse(readFileSync(OUT, 'utf8'));
// Values of an earlier run are read again, so a corrected wiki value replaces them.
for (const m of monsters) {
  if (!m.hitpointsSourceUrl) continue;
  delete m.hitpoints;
  delete m.hitpointsSourceUrl;
}

const known = new Set(monsters.map((m) => m.name.toLowerCase()));

/** Monster name -> { title, raw } of its page on a wiki. */
async function readWiki(site) {
  const pages = new Map();
  for (let i = 0, k = 0; i < monsters.length; i += 50, k++) {
    const group = monsters.slice(i, i + 50).map((m) => ({ name: m.name, asked: site.titles?.[m.name] ?? m.name }));
    const { query } = await batch(site, group.map((g) => g.asked), k);
    const step = new Map([...(query.normalized ?? []), ...(query.redirects ?? [])].map((r) => [r.from, r.to]));
    const byTitle = new Map(Object.values(query.pages).map((p) => [p.title, p.revisions?.[0]?.slots?.main?.['*']]));
    for (const { name, asked } of group) {
      let title = asked;
      for (let hops = 0; step.has(title) && hops < 5; hops++) title = step.get(title);
      // A redirect to another monster of the dataset is not a source for this one.
      if (title.toLowerCase() !== asked.toLowerCase() && known.has(title.toLowerCase())) continue;
      if (byTitle.get(title)) pages.set(name, { title, raw: hpField(site, byTitle.get(title)) });
    }
  }
  return pages;
}

const [enPages, brPages] = await Promise.all([readWiki(EN), readWiki(BR)]);
const link = (site, title) => site.page + encodeURIComponent(title.replace(/ /g, '_')).replace(/'/g, '%27');

function reason(page) {
  if (!page) return 'no page';
  if (page.raw === null) return 'no HP field';
  return !page.raw || /^[?\s-]+$/.test(page.raw) ? 'unknown' : `\`${page.raw.replace(/[`|]/g, ' ')}\``;
}

const redirected = [];
const replaced = [];
const differ = [];
const missing = [];
const brOnly = [];
let fromEn = 0;
for (const [i, m] of monsters.entries()) {
  const [enPage, brPage] = [enPages.get(m.name), brPages.get(m.name)];
  const [en, br] = [exactHp(enPage?.raw), exactHp(brPage?.raw)];
  const old = m.hitpoints;
  if (old !== undefined && (!en || en === old || en !== br)) {
    if (en && en !== old) differ.push(`${m.name}: ${old} / EN ${en} / BR ${brPage?.raw || '-'}`);
    continue;
  }
  const [site, page, hp] = en ? [EN, enPage, en] : [BR, brPage, br];
  if (!hp) {
    missing.push([m.name, reason(enPage), reason(brPage)]);
    continue;
  }
  const url = link(site, page.title);
  if (old !== undefined) replaced.push(`${m.name}: ${old} -> ${hp}`);
  else if (site === EN) fromEn++;
  else brOnly.push([`[${m.name}](${url})`, hp, reason(enPage)]);
  if (page.title.toLowerCase() !== m.name.toLowerCase()) redirected.push(`${m.name} -> ${page.title}: ${hp}`);
  const { id, name, hitpoints: _old, ...rest } = m;
  monsters[i] = { id, name, hitpoints: hp, hitpointsSourceUrl: url, ...rest };
}

const rows = (list) => list.map((r) => `| ${r.join(' | ')} |`).join('\n');
writeFileSync(OUT, JSON.stringify(monsters, null, 2) + '\n');
writeFileSync(REPORT, `# Monster hit points to review

Generated by \`npm run import:monster-hp\`, see [data.md](data.md).

## From TibiaWiki BR alone (${brOnly.length})

No other source has an exact value for these monsters, so nothing confirms them.

| Monster | Hit points | TibiaWiki EN |
|---------|------------|--------------|
${rows(brOnly)}

## Still without hit points (${missing.length} of ${monsters.length})

No source has a single exact number.

| Monster | TibiaWiki EN | TibiaWiki BR |
|---------|--------------|--------------|
${rows(missing)}
`);
console.log({ fromEn, fromBrOnly: brOnly.length, replaced: replaced.length, missing: missing.length });
console.log(`Pages under another title:\n  ${redirected.join('\n  ')}`);
console.log(`Replaced, both wikis agree:\n  ${replaced.join('\n  ')}`);
console.log(`Known values that differ from TibiaWiki EN (kept):\n  ${differ.join('\n  ')}`);
