import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { GemRecommendation, VesselAssignment, ModDefinition, ModGrade, ModSwapRecommendation, OwnedGem, UpgradeRecommendation, Vocation } from '../types';
import type { BuildResult } from '../lib/api';
import { engineText, useT } from '../i18n';
import { findMod, slotKind, slotsForQuality } from '../lib/gems';
import { recommendationsByQuality } from '../lib/vessels';
import { cx, formatNumber, gemName, ROMAN } from '../lib/labels';
import { Gain } from './Gain';
import { GemIcon } from './GemIcon';

function SubHeading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mt-5 mb-2 flex items-center justify-between gap-2 first:mt-0">
      <h3 className="text-xs font-semibold tracking-wider text-parchment-400 uppercase">{children}</h3>
      {aside}
    </div>
  );
}

const Empty = ({ children }: { children: string }) => <p className="text-sm text-parchment-400">{children}</p>;

function ModChip({ name, grade, idle }: { name: string; grade: ModGrade; idle?: string }) {
  const t = useT();
  return (
    <li
      title={idle}
      className={cx('rounded-full border px-2 py-0.5 text-[11px]', idle ? 'border-amber-700/70 bg-amber-950/30 text-parchment-400' : 'border-ink-600 bg-ink-950/60 text-parchment-200')}
    >
      {name} <span className={idle ? 'text-parchment-400' : 'text-gold-300'}>{ROMAN[grade]}</span>
      {idle && <span className="ml-1 text-amber-300">· {t('vessels.idle')}</span>}
    </li>
  );
}

function GemMods({ gem, mods, idle }: { gem: OwnedGem; mods: ModDefinition[]; idle?: VesselAssignment['idle'] }) {
  const t = useT();
  const why = new Map((idle ?? []).map((x) => [x.slot, engineText(t, x.reasonMsg, x.reason)]));
  const refs = slotsForQuality(gem.quality).flatMap((slot) => {
    const ref = gem[slot];
    return ref ? [{ slot, ref, name: findMod(mods, slotKind(slot), ref.modId)?.name ?? `#${ref.modId}` }] : [];
  });
  if (!refs.length) return null;
  return (
    <>
      <ul className="mt-1 flex flex-wrap gap-1">
        {refs.map(({ slot, ref, name }) => (
          <ModChip key={slot} name={name} grade={ref.grade} idle={why.get(slot)} />
        ))}
      </ul>
      {refs.some((r) => why.has(r.slot)) && (
        <ul className="mt-1 space-y-0.5 text-[11px] text-amber-300/90">
          {refs.flatMap(({ slot, name }) => (why.has(slot) ? [<li key={slot}>{name}: {why.get(slot)}</li>] : []))}
        </ul>
      )}
    </>
  );
}

interface VesselsPanelProps {
  vocation: Vocation;
  result: BuildResult;
  mods: ModDefinition[];
  /** Adds a recommended gem to the character (hidden when absent). */
  onAddGem?: (rec: GemRecommendation) => void;
  /** Applies a +1 grade upgrade to every gem with the mod (hidden when absent). */
  onUpgrade?: (u: UpgradeRecommendation) => void;
  /** D71: replaces the mod in that gem (hidden when absent). */
  onSwap?: (s: ModSwapRecommendation) => void;
}

/** Vessel placement, gem recommendations, upgrades and mod swaps. */
export function VesselsPanel({ vocation, result, mods, onAddGem, onUpgrade, onSwap }: VesselsPanelProps) {
  const t = useT();
  const recs = useMemo(() => Object.values(recommendationsByQuality(result.gemRecommendations)).flat(), [result.gemRecommendations]);
  const unlocked = result.vessels.filter((v) => v.unlocked);
  const locked = result.vessels.length - unlocked.length;

  return (
    <div>
      {result.vessels.length === 0 ? (
        <Empty>{t('vessels.none')}</Empty>
      ) : (
        <>
          {unlocked.length > 0 && (
            <ul className="divide-y divide-ink-700 rounded-lg border border-ink-700">
              {unlocked.map((v) => {
                const owned = v.gem && v.source === 'owned' ? v.gem : null;
                return (
                  <li key={v.vesselId} className="px-3 py-1.5">
                    <div className="flex items-center gap-2 text-sm">
                      <GemIcon quality={v.quality} />
                      <span className="text-parchment-100">{t('vessels.vesselN', { n: v.vesselId + 1 })}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-parchment-400">{owned ? gemName(vocation, owned.quality) : t(`quality.${v.quality}`)}</span>
                      {!owned && <span className="shrink-0 text-xs text-amber-300">{t('vessels.emptyAdd')}</span>}
                    </div>
                    {owned && <GemMods gem={owned} mods={mods} idle={v.idle} />}
                  </li>
                );
              })}
            </ul>
          )}
          {locked > 0 && <p className="mt-1.5 text-xs text-parchment-400">{t('vessels.lockedCount', { n: locked })}</p>}
        </>
      )}

      <SubHeading>{t('recs.title')}</SubHeading>
      {recs.length === 0 ? (
        <Empty>{t('recs.none')}</Empty>
      ) : (
        <ol className="divide-y divide-ink-700 rounded-lg border border-ink-700">
          {recs.map((r, i) => (
            <li key={i} className="px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span role="img" aria-label={gemName(vocation, r.quality)} title={gemName(vocation, r.quality)} className="shrink-0">
                  <GemIcon quality={r.quality} />
                </span>
                <ul className="flex min-w-40 flex-1 flex-wrap gap-1">
                  {r.mods.map((m) => (
                    <ModChip key={`${m.kind}-${m.modId}`} name={m.name} grade={m.grade} />
                  ))}
                </ul>
                <Gain effect={r.effect} score={r.gain} />
                {onAddGem && (
                  <button type="button" onClick={() => onAddGem(r)} title={t('recs.add')} className="shrink-0 rounded-md border border-gold-600 bg-gold-700/30 px-2 py-0.5 text-xs font-medium text-gold-300 hover:bg-gold-700/50">
                    + {t('recs.addShort')}
                  </button>
                )}
              </div>
              {r.replaces && <p className="mt-1 text-xs text-amber-300">{t('recs.replaces')}</p>}
              {(r.reason || !!r.similar?.length) && (
                <details className="mt-1 text-xs text-parchment-400">
                  <summary className="cursor-pointer hover:text-parchment-200">{t('recs.why')}</summary>
                  {r.reason && <p className="mt-1">{engineText(t, r.reasonMsg, r.reason)}</p>}
                  {!!r.similar?.length && (
                    <p className="mt-1">
                      {t('recs.similar')}{' '}
                      {r.similar.map((s) => `${s.name} (${t(`slot.${s.slot}`)}, ${s.relative}%)`).join(' · ')}
                    </p>
                  )}
                </details>
              )}
            </li>
          ))}
        </ol>
      )}

      {result.upgradeRecommendations.length === 0 ? (
        <p className="mt-3 text-xs text-parchment-400">{t(result.vessels.some((v) => v.unlocked && !v.gem) ? 'upgrades.fillFirst' : 'upgrades.none')}</p>
      ) : (
        <>
          <SubHeading>{t('upgrades.title')}</SubHeading>
          <ol className="divide-y divide-ink-700 rounded-lg border border-ink-700">
          {result.upgradeRecommendations.map((u) => (
            <li key={`${u.kind}-${u.modId}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-sm">
              <span className="min-w-0 flex-1 basis-full text-parchment-200 sm:basis-0">
                {u.name}
                <span className="text-parchment-400"> · {t('upgrades.gems', { n: u.gems })}</span>
              </span>
              <span className="shrink-0 tabular-nums text-gold-300">
                {ROMAN[u.fromGrade]} → {ROMAN[u.toGrade]}
              </span>
              <Gain effect={u.effect} score={u.gain} />
              {u.gainToMax !== undefined && u.toGrade < 4 && (
                <span className="hidden shrink-0 items-center gap-1 text-[11px] text-parchment-400 sm:inline-flex">
                  {t('upgrades.toMax')}
                  <Gain effect={u.effectToMax} score={u.gainToMax} className="opacity-75" />
                </span>
              )}
              {onUpgrade && (
                <button type="button" onClick={() => onUpgrade(u)} className="rounded-md border border-gold-600 bg-gold-700/30 px-2 py-0.5 text-xs font-medium text-gold-300 hover:bg-gold-700/50 shrink-0">
                  {t('upgrades.apply')}
                </button>
              )}
            </li>
          ))}
          </ol>
        </>
      )}

      {!!result.modSwaps?.length && (
        <>
          <SubHeading>{t('swaps.title')}</SubHeading>
          <p className="mb-1 text-xs text-parchment-400">{t('swaps.note')}</p>
          <ol className="divide-y divide-ink-700 rounded-lg border border-ink-700">
          {result.modSwaps.map((s) => (
            <li key={`${s.gemId}-${s.slot}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-sm">
              <GemIcon quality={s.quality} />
              <span className="shrink-0 text-xs text-parchment-400">
                {t('vessels.vesselN', { n: s.vesselId + 1 })} · {t(`slot.${s.slot}`)}
              </span>
              <span className="min-w-0 flex-1 text-parchment-200">
                <span className="text-parchment-400 line-through">
                  {s.from.name} {ROMAN[s.from.grade]}
                </span>{' '}
                → {s.to.name} <span className="text-gold-300">{ROMAN[s.to.grade]}</span>
              </span>
              <Gain effect={s.effect} score={s.gain} />
              {onSwap && (
                <button type="button" onClick={() => onSwap(s)} className="rounded-md border border-gold-600 bg-gold-700/30 px-2 py-0.5 text-xs font-medium text-gold-300 hover:bg-gold-700/50 shrink-0">
                  {t('swaps.apply')}
                </button>
              )}
            </li>
          ))}
          </ol>
        </>
      )}
    </div>
  );
}

/** How the spells of the build count in this fight, collapsed by default. */
export function SpellUsagePanel({ spells }: { spells: BuildResult['spells'] }) {
  const t = useT();
  const spellsId = useId();
  const [spellsOpen, setSpellsOpen] = useState(false);
  return (
    <>
      <SubHeading
        aside={
          spells.length > 0 && (
            <button
              type="button"
              aria-expanded={spellsOpen}
              aria-controls={spellsId}
              onClick={() => setSpellsOpen((o) => !o)}
              className="text-xs text-gold-400 hover:underline"
            >
              {spellsOpen ? t('common.hide') : `${t('common.show')} (${spells.length})`}
            </button>
          )
        }
      >
        {t('spells.title')}
      </SubHeading>
      {spells.length === 0 ? (
        <Empty>{t('spells.none')}</Empty>
      ) : (
        <ul id={spellsId} hidden={!spellsOpen} className="divide-y divide-ink-700 rounded-lg border border-ink-700">
          {spells.map((s) => (
            <li key={s.name} className="px-3 py-1.5 text-sm">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className={s.useful ? 'text-weak' : 'text-resist'}>
                  {s.useful ? '✓' : '✗'}
                </span>
                <span className="sr-only">{s.useful ? t('spells.useful') : t('spells.notUseful')}:</span>
                <span className="min-w-0 flex-1 truncate text-parchment-100">{s.name}</span>
                {s.share !== undefined && s.share > 0 && (
                  <span className="shrink-0 text-xs tabular-nums text-gold-300">{t('spells.share', { share: formatNumber(Math.round(s.share)) })}</span>
                )}
                <span className="shrink-0 text-xs tabular-nums text-parchment-300">
                  {t('spells.targets', { n: formatNumber(Math.round(s.expectedTargets * 10) / 10) })}
                </span>
              </div>
              {s.reason && <p className="mt-0.5 pl-5 text-xs text-parchment-400">{engineText(t, s.reasonMsg, s.reason)}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
