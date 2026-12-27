/** Creature pages of TibiaWiki (EN) and TibiaWiki BR through the MediaWiki API, cached in scripts/.cache/monster-hp/. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CACHE = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), '.cache', 'monster-hp');
export const EN = { key: 'en', api: 'https://tibia.fandom.com/api.php', page: 'https://tibia.fandom.com/wiki/', infobox: /\{\{\s*Infobox[ _]Creature/i };
export const BR = { key: 'br', api: 'https://www.tibiawiki.com.br/api.php', page: 'https://www.tibiawiki.com.br/wiki/', infobox: /\{\{\s*Infobox[ _]Criatura/i };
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

/** Monster name -> { title, raw } of its page on a wiki; `raw` = `parse(page text)`, null without a creature infobox. */
export async function readWiki(site, monsters, parse) {
  const known = new Set(monsters.map((m) => m.name.toLowerCase()));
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
      if (byTitle.get(title)) pages.set(name, { title, raw: site.infobox.test(byTitle.get(title)) ? parse(byTitle.get(title)) : null });
    }
  }
  return pages;
}

export const link = (site, title) => site.page + encodeURIComponent(title.replace(/ /g, '_')).replace(/'/g, '%27');
