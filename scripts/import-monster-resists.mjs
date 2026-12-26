/**
 * D174: offline import of monster elemental resistances from two wikis, on top of tibiopedia.pl.
 *
 * Run after the scraper, which drops these values.
 *
 * Usage: npm run import:monster-resists [-- --refresh] [-- --survey]
 *
 * Sources (cached with the hit points, see lib/monster-wikis.mjs and THIRD_PARTY_NOTICES.md): the `*DmgMod` fields of
 * the creature infoboxes of TibiaWiki (EN) and TibiaWiki BR. In `elementModifiers` of src/data/monsters.json this
 * - replaces a tibiopedia.pl value when both wikis agree on another one,
 * - fills a missing value from TibiaWiki, else from TibiaWiki BR,
 * - takes TibiaWiki, else TibiaWiki BR, for a monster that tibiopedia.pl lists as neutral to everything (its default
 *   for creatures without data),
 * and stores the wiki page in `elementsSourceUrl`. A page that lists immunity to everything is skipped. Only exact numbers count ("100%?" is not a known value).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BR, EN, link, readWiki } from './lib/monster-wikis.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'src', 'data', 'monsters.json');
const ELEMENTS = ['physical', 'fire', 'earth', 'energy', 'ice', 'holy', 'death'];

/** Exact damage modifiers (%) of a creature infobox. */
function modifiers(text) {
  const out = {};
  for (const e of ELEMENTS) {
    const raw = text.match(new RegExp(`^[ \\t]*\\|[ \\t]*${e}DmgMod[ \\t]*=[ \\t]*(\\d+)[ \\t]*%?[ \\t]*$`, 'im'))?.[1];
    if (raw !== undefined) out[e] = Number(raw);
  }
  // Immune to everything = a phase of the fight in which it cannot be hurt, not its resistances.
  return Object.values(out).some((x) => x > 0) ? out : {};
}

const monsters = JSON.parse(readFileSync(OUT, 'utf8'));
const [enPages, brPages] = await Promise.all([EN, BR].map((site) => readWiki(site, monsters, modifiers)));

const changed = [];
const kept = [];
for (const [i, m] of monsters.entries()) {
  const [enPage, brPage] = [enPages.get(m.name), brPages.get(m.name)];
  const [en, br] = [enPage?.raw ?? {}, brPage?.raw ?? {}];
  const old = m.elementModifiers;
  const open = ELEMENTS.every((e) => (old[e] ?? 100) === 100);
  const next = {};
  let source = null;
  for (const e of ELEMENTS) {
    const wiki = en[e] ?? br[e];
    const take = wiki !== undefined && wiki !== old[e] && (open || old[e] === undefined || en[e] === br[e]);
    const value = take ? wiki : old[e];
    if (value !== undefined) next[e] = value;
    if (take) {
      if ((old[e] ?? 100) !== wiki) changed.push([m.id, m.name, e, old[e] ?? '-', wiki, en[e] !== undefined ? 'EN' : 'BR']);
      source ??= en[e] !== undefined ? link(EN, enPage.title) : link(BR, brPage.title);
    } else if (wiki !== undefined && wiki !== old[e]) kept.push(`${m.name} ${e}: ${old[e]} / EN ${en[e] ?? '-'} / BR ${br[e] ?? '-'}`);
  }
  if (!source) continue;
  monsters[i] = { ...m, elementModifiers: next, elementsSourceUrl: source };
}

if (!process.argv.includes('--survey')) writeFileSync(OUT, JSON.stringify(monsters, null, 2) + '\n');
console.log({ values: changed.length, monsters: new Set(changed.map((c) => c[0])).size, kept: kept.length });
console.log(`Changed:\n  ${changed.map((c) => c.slice(1).join(' ')).join('\n  ')}`);
console.log(`Differ from a wiki, kept (the wikis do not agree):\n  ${kept.join('\n  ')}`);
