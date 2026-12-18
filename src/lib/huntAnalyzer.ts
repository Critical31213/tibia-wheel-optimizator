import { MAX_MONSTERS, MAX_WEIGHT, type MonsterEntry } from './inputState';

function timestamp(raw: string) {
  const iso = raw.replace(', ', 'T');
  const ms = Date.parse(iso + 'Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === iso ? ms : NaN;
}

/** Analyzer timestamps are local wall time. Use their difference, never the truncated Session minutes. */
export function parseHunt(text: string, resolve: (name: string) => string | undefined) {
  const lines = text.split(/\r?\n/).map(line => line.trim());
  const start = lines.findIndex(line => /^Killed Monsters:$/i.test(line));
  for (const key of ['Killed Monsters', 'Session data', 'Damage/h', 'Healing/h', 'Damage', 'Healing']) {
    if (lines.filter(line => line.toLowerCase().startsWith(key.toLowerCase() + ':')).length > 1) return null;
  }
  const header = start < 0 ? lines : lines.slice(0, start);
  const dates = header.join('\n').match(/^Session data: From (\d{4}-\d\d-\d\d, \d\d:\d\d:\d\d) to (\d{4}-\d\d-\d\d, \d\d:\d\d:\d\d)$/im);
  const elapsed = dates ? (timestamp(dates[2]) - timestamp(dates[1])) / 1000 : 0;
  const seconds = elapsed > 0 ? elapsed : null;
  const rounded = new Set<string>();
  const value = (key: string) => {
    const raw = header.find(line => line.startsWith(key + ':'))?.slice(key.length + 1).trim();
    const match = raw?.match(/^(\d+|\d{1,3}(?:,\d{3})+)(?:\s*(k))?$/i);
    if (!match) return null;
    if (match[2]) rounded.add(key);
    const number = Number(match[1].replaceAll(',', '')) * (match[2] ? 1000 : 1);
    return Number.isSafeInteger(number) ? number : null;
  };
  const perSecond = (key: string, time: number | null) => {
    const amount = value(key);
    return time && amount !== null ? amount / time : null;
  };
  const counts = new Map<string, number>();
  const skipped: string[] = [];
  for (const line of start < 0 ? [] : lines.slice(start + 1)) {
    if (!line) continue;
    if (line.endsWith(':')) break;
    const row = /^(\d+|\d{1,3}(?:,\d{3})+)x\s+(.+)$/i.exec(line);
    if (!row) return null;
    const count = Number(row[1].replaceAll(',', ''));
    if (!Number.isSafeInteger(count) || count <= 0) return null;
    const id = resolve(row[2]);
    if (id) counts.set(id, (counts.get(id) ?? 0) + count);
    else skipped.push(row[2]);
  }
  if (!counts.size && !skipped.length) {
    if (start >= 0 || (value('Damage/h') === null && value('Healing/h') === null)) return null;
  }
  // The client can use a different time base for Damage/h than for Session.
  const damage = value('Damage');
  const rate = value('Damage/h');
  const rateMinutes = damage && rate ? 60 * damage / rate : null;
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const entries: MonsterEntry[] = sorted.slice(0, MAX_MONSTERS).map(([id, weight]) => ({ id, weight }));
  skipped.push(...sorted.slice(MAX_MONSTERS).map(([id]) => id));
  return {
    rateMinutes, rounded, entries, skipped, seconds, tooLarge: entries.some(row => row.weight > MAX_WEIGHT),
    dps: perSecond('Damage', seconds), healing: perSecond('Healing', seconds),
    hourlyDps: perSecond('Damage/h', 3600), hourlyHealing: perSecond('Healing/h', 3600),
  };
}
