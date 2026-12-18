import { getEngineWheel, vesselKeyOf, vesselSpots } from '../engine/wheel/build';
import { parseOwnWheel } from './compare';
import hunts from './fixtures/paladinHunts.json';
import { decodePlannerCode } from '../data/wheel/plannerCode';
import raubritter from './fixtures/raubritter.json';
import { describe, expect, it } from 'vitest';
import { searchMonsters } from '../data';
import { parseHunt } from './huntAnalyzer';

const read = (s: string) => parseHunt(s, name => searchMonsters(name).find(m => m.name.toLowerCase() === name)?.id);
const report = `Session data: From 2026-01-01, 23:43:15 to 2026-01-02, 00:29:01
Session: 00:45h
Damage: 2,746,000
Damage/h: 3,636,000
Healing: 274,600
Healing/h: 367,200
Killed Monsters:
  51x dragolisk
  13x mega dragon
  42x wardragon
Looted Items:
  30x dragon`;

describe('Hunt Analyzer', () => {
  it('keeps elapsed time and hourly rates separate, ignoring loot', () => {
    const r = read(report.replaceAll('\n', '\r\n'))!;
    expect(r.seconds).toBe(2746);
    expect(r.dps).toBeCloseTo(1000, 3);
    expect(r.hourlyDps).toBeCloseTo(1010, 3);
    expect(r.healing).toBeCloseTo(100, 3);
    expect(r.hourlyHealing).toBeCloseTo(102);
    expect(r.entries).toEqual([{ id: 'dragolisk', weight: 51 }, { id: 'wardragon', weight: 42 }, { id: 'mega-dragon', weight: 13 }]);
  });
  it('reads hourly fields from a video without guessing duration or kill weights', () => {
    expect(read('Damage/h: 7,200,000\nHealing/h: 360,000')).toMatchObject({
      entries: [], seconds: null, dps: null, hourlyDps: 2000, hourlyHealing: 100,
    });
    expect(read('Damage/h: 3,600\nDamage/h: 7,200')).toBeNull();
    expect(read('Raw XP/h: 3,600')).toBeNull();
  });
  it('rejects ambiguous inputs and never substitutes fuzzy matches', () => {
    expect(read(report + '\n' + report)).toBeNull();
    expect(read('Killed Monsters:\n2x mega drag')).toMatchObject({ entries: [], skipped: ['mega drag'], dps: null });
    expect(read('Killed Monsters:\n2x dragon\n1x dragon')).toMatchObject({ entries: [{ id: 'dragon', weight: 3 }] });
    expect(read('Killed Monsters:\n0x dragon')).toBeNull();
    expect(read('Killed Monsters:\n100,000x dragon')?.tooLarge).toBe(true);
    expect(read(report.replace('2026-01-02','2026-01-01'))?.dps).toBeNull();
  });
});

// User-provided Raubritter screenshots. Only the hourly rates have a time base precise enough for comparison.
it('reads compact Analyzer numbers and preserves the precision of each field', () => {
  const hunt = read(raubritter.report)!;
  expect(hunt.seconds).toBeNull();
  expect(hunt.hourlyDps).toBeCloseTo(4164.44);
  expect(hunt.hourlyHealing).toBeCloseTo(801.36);
  expect([...hunt.rounded]).toEqual(['Damage', 'Damage/h']);
  expect(hunt.entries.reduce((n, m) => n + m.weight, 0)).toBe(1407);
  expect(hunt.skipped).toEqual([]);
});

it('keeps screenshot rate windows separate from elapsed and party time', () => {
  const rates = hunts.sessions.map(({ report }) => read(report)!);
  expect(rates.map(r => Math.round(r.hourlyDps!))).toEqual([2038, 2050, 707, 2276, 2272]);
  expect(rates.map(r => Math.round(r.rateMinutes!))).toEqual([46, 34, 107, 42, 37]);
  expect(rates.every(r => r.seconds === null && !r.entries.length)).toBe(true);
  for (const [spot, code] of Object.entries(hunts.wheels)) {
    const wheel = decodePlannerCode(code);
    expect(wheel.vocation).toBe('paladin');
    expect(Object.values(wheel.points).reduce((a, b) => a + b, 0)).toBe(850);
    expect(wheel.vessels.length).toBe(spot === 'root' ? 5 : 3);
    const grid = getEngineWheel(wheel.vocation);
    const points = parseOwnWheel(code)!.points;
    const key = vesselKeyOf(grid, grid.slices.map(s => points[s.slice.id] ?? 0));
    expect(vesselSpots(grid, key).filter(s => s.unlocked)).toHaveLength(3);
  }
});
