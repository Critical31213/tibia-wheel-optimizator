/**
 * D162: exact fewest points for a set of wheel requirements (filled slices, unlocked gem vessels, revelation points).
 *
 * The four domains form a ring and touch only through two slice pairs per border. Every filling of a domain is reduced
 * to its "behaviour": which border slices it reaches for each set of border slices unlocked from outside. Domains are
 * joined by behaviour, keeping the cheapest fillings, so the result is exact without enumerating the whole wheel.
 */
import { type EngineWheel, RM_SLICE_POINTS } from './build';

const DOMAINS = 4;
/** Border slices of a domain: 0, 1 shared with the previous domain in the ring, 2, 3 with the next one. */
const PORTS = 4;
const INPUTS = 1 << PORTS;
const FROM_PREV = 3;
/** Behaviour output bit: every filled slice is unlocked. */
const ALL = 1 << PORTS;
/** At most this many equally cheap fillings are kept. */
export const MAX_ROUTES = 64;

/** Per set of outside unlocks (index): reached border slices plus `ALL`. */
interface Behaviour {
  id: number;
  out: Uint8Array;
}

interface Filling {
  behaviour: Behaviour;
  vessels: number;
  cost: number;
  /** Bit sums (2 ** slice index) of the filled slices, all of the same cost. */
  masks: number[];
}

/** One filling of a domain, with an optional partly filled slice (`room` points). */
interface DomainFilling {
  mask: number;
  slices: ReadonlySet<number>;
  behaviour: Behaviour;
  vessels: number;
  cost: number;
  points: number;
  room: number;
}

export interface Requirement {
  /** Slices to fill. */
  slices: readonly number[];
  /** Unlocked gem vessels (at least). */
  vessels?: number;
  /** Revelation points per domain from slices, given the number of unlocked vessels (Revelation Mastery gems). */
  points?: (vessels: number) => readonly number[];
}

export interface Cheapest {
  /** Infinity: never. */
  cost: number;
  /** Equally cheap sets of filled slices in unlock order; a partial slice for the revelation points is not listed. */
  routes: number[][];
}

class Reach {
  private readonly behaviours: Behaviour[] = [];
  private readonly behaviourIds = new Map<string, Behaviour>();
  private readonly joined = new Map<number, Behaviour>();
  private readonly closed = new Map<number, boolean>();
  private readonly fillings: DomainFilling[][];
  private readonly domainCache = new Map<string, Filling[]>();
  private readonly chainCache = new Map<string, Filling[]>();

  private readonly wheel: EngineWheel;

  constructor(wheel: EngineWheel) {
    this.wheel = wheel;
    this.fillings = Array.from({ length: DOMAINS }, (_, d) => this.domainFillings(d));
  }

  private intern(out: Uint8Array): Behaviour {
    const key = out.join();
    let b = this.behaviourIds.get(key);
    if (!b) {
      b = { id: this.behaviours.length, out };
      this.behaviours.push(b);
      this.behaviourIds.set(key, b);
    }
    return b;
  }

  /** Every filling of domain `d` that some set of outside unlocks makes legal. */
  private domainFillings(d: number): DomainFilling[] {
    const { slices } = this.wheel;
    const own = slices.filter((s) => s.domainIdx === d);
    const border = (other: number) =>
      own.filter((s) => s.unlockedBy.some((j) => slices[j].domainIdx === other)).sort((a, b) => a.capacity - b.capacity || a.idx - b.idx).map((s) => s.idx);
    const ports = [...border((d + DOMAINS - 1) % DOMAINS), ...border((d + 1) % DOMAINS)];
    const out: DomainFilling[] = [];
    for (let bits = 0; bits < 1 << own.length; bits++) {
      const full = own.filter((_, k) => bits & (1 << k));
      const set = new Set(full.map((s) => s.idx));
      const reached = Array.from({ length: INPUTS }, (_, input) => {
        const seen = new Set<number>();
        const todo = full.filter((s) => s.initiallyUnlocked || ports.some((p, k) => p === s.idx && input & (1 << k))).map((s) => s.idx);
        while (todo.length) {
          const i = todo.pop()!;
          if (seen.has(i)) continue;
          seen.add(i);
          for (const s of full) if (!seen.has(s.idx) && s.unlockedBy.includes(i)) todo.push(s.idx);
        }
        return seen;
      });
      if (reached[INPUTS - 1].size < full.length) continue;
      const base = {
        mask: full.reduce((a, s) => a + 2 ** s.idx, 0),
        slices: set,
        vessels: full.filter((s) => s.kind === 'vessel').length,
        cost: full.reduce((a, s) => a + s.capacity, 0),
        points: full.reduce((a, s) => a + s.capacity + (s.kind === 'rm' ? RM_SLICE_POINTS : 0), 0),
      };
      for (const open of [null, ...own.filter((s) => !set.has(s.idx))]) {
        const behaviour = this.intern(
          Uint8Array.from(reached, (seen, input) => {
            const ports_ = ports.reduce((a, p, k) => a | (seen.has(p) ? 1 << k : 0), 0);
            const openOk = !open || open.initiallyUnlocked || ports.some((p, k) => p === open.idx && input & (1 << k)) || open.unlockedBy.some((j) => seen.has(j));
            return ports_ | (seen.size === full.length && openOk ? ALL : 0);
          }),
        );
        if (behaviour.out[INPUTS - 1] & ALL) out.push({ ...base, behaviour, room: open?.capacity ?? 0 });
      }
    }
    return out;
  }

  /** Cheapest fillings per behaviour and vessel count; fillings beaten by a cheaper one of the same use are dropped. */
  private compact(all: Iterable<Filling>): Filling[] {
    const best = new Map<number, Filling>();
    for (const f of all) {
      const key = f.behaviour.id * 16 + f.vessels;
      const cur = best.get(key);
      if (!cur || f.cost < cur.cost) best.set(key, { ...f, masks: f.masks.slice(0, MAX_ROUTES) });
      else if (f.cost === cur.cost) for (const m of f.masks) if (cur.masks.length < MAX_ROUTES && !cur.masks.includes(m)) cur.masks.push(m);
    }
    const kept: Filling[] = [];
    for (const f of [...best.values()].sort((a, b) => a.cost - b.cost)) {
      const beaten = kept.some((k) => k.cost < f.cost && k.vessels === f.vessels && f.behaviour.out.every((x, e) => (k.behaviour.out[e] & x) === x));
      if (!beaten) kept.push(f);
    }
    return kept;
  }

  /** Fillings of domain `d` with the required slices and at least `need` revelation points. */
  private domain(d: number, required: readonly number[], need: number): Filling[] {
    const mine = required.filter((i) => this.wheel.slices[i].domainIdx === d);
    const key = `${d}|${mine.join()}|${need}`;
    let out = this.domainCache.get(key);
    if (!out) {
      const fits: Filling[] = [];
      for (const f of this.fillings[d]) {
        const top = Math.max(0, need - f.points);
        if ((top > 0 ? f.room < top : f.room > 0) || !mine.every((i) => f.slices.has(i))) continue;
        fits.push({ behaviour: f.behaviour, vessels: f.vessels, cost: f.cost + top, masks: [f.mask] });
      }
      out = this.compact(fits);
      remember(this.domainCache, key, out);
    }
    return out;
  }

  /** Behaviour of `a` followed by `b` in the ring. */
  private join(a: Behaviour, b: Behaviour): Behaviour {
    const key = a.id * 65536 + b.id;
    let c = this.joined.get(key);
    if (!c) {
      c = this.intern(
        Uint8Array.from({ length: INPUTS }, (_, input) => {
          let x = a.out[input & FROM_PREV];
          let y = 0;
          for (;;) {
            y = b.out[(input & ~FROM_PREV) | ((x >> 2) & FROM_PREV)];
            const next = a.out[(input & FROM_PREV) | ((y & FROM_PREV) << 2)];
            if (next === x) break;
            x = next;
          }
          return (x & FROM_PREV) | (y & ~FROM_PREV & ~ALL) | (x & y & ALL);
        }),
      );
      this.joined.set(key, c);
    }
    return c;
  }

  /** Whether `a` and `b`, touching on both borders, unlock each other completely. */
  private closes(a: Behaviour, b: Behaviour): boolean {
    const key = a.id * 65536 + b.id;
    let ok = this.closed.get(key);
    if (ok === undefined) {
      const across = (x: number) => ((x >> 2) & FROM_PREV) | ((x & FROM_PREV) << 2);
      let x = a.out[0];
      for (;;) {
        const y = b.out[across(x)];
        const next = a.out[across(y)];
        if (next === x) {
          ok = !!(x & y & ALL);
          break;
        }
        x = next;
      }
      this.closed.set(key, ok);
    }
    return ok;
  }

  /** The three domains after `d` in the ring. */
  private others(d: number, required: readonly number[], need: readonly number[]): Filling[] {
    const ds = [1, 2, 3].map((k) => (d + k) % DOMAINS);
    const key = `${d}|${required.filter((i) => this.wheel.slices[i].domainIdx !== d).join()}|${ds.map((x) => need[x]).join()}`;
    let out = this.chainCache.get(key);
    if (!out) {
      out = ds
        .map((x) => this.domain(x, required, need[x]))
        .reduce((a, b) => {
          const all: Filling[] = [];
          for (const x of a) for (const y of b) {
            const behaviour = this.join(x.behaviour, y.behaviour);
            if (behaviour.out[INPUTS - 1] & ALL) all.push({ behaviour, vessels: x.vessels + y.vessels, cost: x.cost + y.cost, masks: pairSums(x.masks, y.masks) });
          }
          return this.compact(all);
        });
      remember(this.chainCache, key, out);
    }
    return out;
  }

  cheapest(q: Requirement): Cheapest {
    const required = [...new Set(q.slices)].sort((a, b) => a - b);
    const min = q.vessels ?? 0;
    let cost = Infinity;
    let masks = new Set<number>();
    const seen = new Map<string, number>();
    for (let k = this.wheel.vesselTiles.length; k >= min; k--) {
      const need = (q.points?.(k) ?? [0, 0, 0, 0]).map((x) => Math.max(0, Math.ceil(x)));
      // Close the ring at a domain with a points requirement: the other three stay cached.
      const d = Math.max(0, need.findIndex((x) => x > 0));
      const key = need.join();
      // The same need was already solved for every vessel count from `k` up to the one that asked first.
      if (seen.has(key)) continue;
      let low = k;
      while (low > min && (q.points?.(low - 1) ?? [0, 0, 0, 0]).map((x) => Math.max(0, Math.ceil(x))).join() === key) low--;
      seen.set(key, low);
      const mine = this.domain(d, required, need[d]);
      for (const x of this.others(d, required, need)) for (const y of mine) {
        const c = x.cost + y.cost;
        const v = x.vessels + y.vessels;
        if (c > cost || v < low || v > k || !this.closes(x.behaviour, y.behaviour)) continue;
        if (c < cost) {
          cost = c;
          masks = new Set();
        }
        for (const m of pairSums(x.masks, y.masks)) if (masks.size < MAX_ROUTES) masks.add(m);
      }
    }
    return { cost, routes: [...masks].sort((a, b) => a - b).map((m) => this.unlockOrder(m)) };
  }

  private unlockOrder(mask: number): number[] {
    const left = this.wheel.slices.filter((s) => Math.floor(mask / 2 ** s.idx) % 2 === 1);
    const out: number[] = [];
    while (left.length) {
      const k = left.findIndex((s) => s.initiallyUnlocked || s.unlockedBy.some((j) => out.includes(j)));
      out.push(left.splice(k, 1)[0].idx);
    }
    return out;
  }
}

function pairSums(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  for (const x of a) for (const y of b) {
    if (out.length >= MAX_ROUTES) return out;
    out.push(x + y);
  }
  return out;
}

const CACHE_SIZE = 500;
function remember<T>(cache: Map<string, T>, key: string, value: T) {
  cache.set(key, value);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
}

const reaches = new WeakMap<EngineWheel, Reach>();

/** Fewest points (and the equally cheap fills) that meet one of the alternative slice sets `anyOf` plus the rest of `q`. */
export function cheapestFill(wheel: EngineWheel, anyOf: readonly (readonly number[])[], q: Omit<Requirement, 'slices'> = {}): Cheapest {
  let r = reaches.get(wheel);
  if (!r) reaches.set(wheel, (r = new Reach(wheel)));
  let best: Cheapest = { cost: Infinity, routes: [] };
  for (const slices of anyOf) {
    const x = r.cheapest({ ...q, slices });
    if (x.cost < best.cost) best = x;
    else if (x.cost === best.cost && x.cost < Infinity) {
      const have = new Set(best.routes.map((y) => [...y].sort((a, b) => a - b).join()));
      best = { cost: best.cost, routes: [...best.routes, ...x.routes.filter((y) => !have.has([...y].sort((a, b) => a - b).join()))].slice(0, MAX_ROUTES) };
    }
  }
  return best;
}
