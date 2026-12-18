import { useDeferredValue, useMemo, useState } from 'react';
import { useOptimizer } from './hooks/useOptimizer';
import { CharacterPanel } from './components/CharacterPanel';
import { EquipmentPanel } from './components/EquipmentPanel';
import { DebugCopy } from './components/DebugCopy';
import { ExportPanel } from './components/ExportPanel';
import { FightContextPanel } from './components/FightContextPanel';
import { GemsPanel } from './components/GemsPanel';
import { LanguageSwitch } from './components/LanguageSwitch';
import { MonsterSearch } from './components/MonsterSearch';
import { NotesPanel } from './components/NotesPanel';
import { Panel } from './components/Panel';
import { ResultsPanel } from './components/ResultsPanel';
import { ComparePanel } from './components/ComparePanel';
import { parseOwnWheel } from './lib/compare';
import { RotationPanel } from './components/RotationPanel';
import { VesselsPanel } from './components/VesselsPanel';
import { VocationPicker } from './components/VocationPicker';
import { WeaponResultPanel } from './components/WeaponResultPanel';
import { WheelChart } from './components/WheelChart';
import { usePersistentCompareCode, usePersistentGear, usePersistentGems, usePersistentWeapons } from './hooks/usePerVocationStorage';
import { gemFromRecommendation, setModGrade, updateGem } from './lib/gems';
import { usePersistentInputs } from './hooks/usePersistentInputs';
import { usePersistentSpellPrefs } from './hooks/usePersistentSpellPrefs';
import { useT } from './i18n';
import { CUSTOM_ROTATION_ID } from './types';
import { getCustomRotationSpells, getExcludableSpells, getWeapon, getForceableSpells, getMonsterById, getRotationPresets, getStanceOptions, getTargetSpells, getWheel, requirementPoints, revelationOptions, useMonsterData } from './lib/api';
import { stanceNames } from './lib/spellPrefs';
import type { BuildResult } from './lib/api';
import { characterOf, contextOf } from './lib/inputState';
import { gearInput } from './lib/gear';
import { resolveMonsters } from './lib/monsters';
import { emptyUnlockedByQuality } from './lib/vessels';
import { SMALL_PULL_SHARE, smallPullTargets, smallPullWins } from './lib/smallPull';
import { formatEffect, VOCATION_LABELS } from './lib/labels';
import { resetVocation } from './lib/inputStorage';
import type { Vocation } from './types';
import { AUTO_ATTACK_UPTIME } from './data/character';

/** D101: a reset remounts the optimizer, so every per-vocation hook reads its (now empty) storage again. */
export default function App() {
  const [epoch, setEpoch] = useState(0);
  return <Optimizer key={epoch} onReset={() => setEpoch((e) => e + 1)} />;
}

function Optimizer({ onReset }: { onReset: () => void }) {
  const t = useT();
  const [inputs, update] = usePersistentInputs();
  const [gems, setGems] = usePersistentGems(inputs.vocation);
  const [spellPrefs, updateSpellPrefs] = usePersistentSpellPrefs(inputs.vocation);
  const deferredPrefs = useDeferredValue(spellPrefs);
  const [weaponPrefs, setWeaponPrefs] = usePersistentWeapons(inputs.vocation);
  const deferredWeapons = useDeferredValue(weaponPrefs);
  const [gear, setGear] = usePersistentGear(inputs.vocation);
  const deferredGear = useDeferredValue(gear);
  const [compareCode, setCompareCode] = usePersistentCompareCode(inputs.vocation);
  const [searchMode, setSearchMode] = useState<'fast' | 'accurate' | 'deep'>('accurate');
  const [preview, setPreview] = useState<'main' | 'small' | 'own'>('main');
  const own = useMemo(() => parseOwnWheel(compareCode), [compareCode]);
  const compareWith = own && own.vocation === inputs.vocation ? own.points : undefined;
  const deferredCompare = useDeferredValue(compareWith);
  const presets = useMemo(() => getRotationPresets(inputs.vocation), [inputs.vocation]);
  const forceable = useMemo(() => getForceableSpells(inputs.vocation), [inputs.vocation]);
  const customSpells = useMemo(() => getCustomRotationSpells(inputs.vocation), [inputs.vocation]);
  const excludable = useMemo(() => getExcludableSpells(inputs.vocation), [inputs.vocation]);
  const targetSpells = useMemo(() => getTargetSpells(inputs.vocation), [inputs.vocation]);
  const stanceOptions = useMemo(() => getStanceOptions(inputs.vocation), [inputs.vocation]);
  const monstersReady = useMonsterData();
  const deferred = useDeferredValue(inputs);
  const deferredGems = useDeferredValue(gems);

  const wheel = useMemo(() => getWheel(inputs.vocation), [inputs.vocation]);
  const maxPoints = wheel.totalCapacity;
  const spot = useMemo(
    () => (monstersReady ? resolveMonsters(inputs.monsters, getMonsterById) : []),
    [inputs.monsters, monstersReady],
  );
  const context = useMemo(() => contextOf(inputs), [inputs]);

  const points = Math.min(deferred.points, maxPoints);
  const deferredSpot = useMemo(
    () => (monstersReady ? resolveMonsters(deferred.monsters, getMonsterById) : []),
    [deferred.monsters, monstersReady],
  );
  const character = useMemo(() => characterOf(deferred), [deferred]);
  const { mode } = deferred;
  const { rotationId, forcedSpells, forcedStage2, forcedRevelations, stance, customRotation, excludedSpells, targets: spellTargets, minVessels, autoAttack } = deferredPrefs;
  const revelationReach = useMemo(
    () => revelationOptions({ vocation: deferred.vocation, points, gems: deferredGems, character, forcedSpells, forcedStage2 }),
    [deferred.vocation, points, deferredGems, character, forcedSpells, forcedStage2],
  );
  const requirement = useMemo(() => requirementPoints({ vocation: deferred.vocation, forcedSpells, forcedStage2 }), [deferred.vocation, forcedSpells, forcedStage2]);
  const meleeSkill = deferred.vocation === 'knight' ? deferred.meleeSkill : null;
  const gearRequest = useMemo(() => gearInput(deferredGear), [deferredGear]);
  const request = useMemo(
    () =>
      points > 0
        ? {
            vocation: deferred.vocation,
            points,
            monster: null,
            monsters: deferredSpot,
            priority: deferred.priority,
            context: { mode },
            gems: deferredGems,
            character,
            meleeSkill: meleeSkill ?? undefined,
            alternatives: searchMode === 'deep' && mode === 'hunt' ? 3 : 0,
            searchMode,
            rotationId: rotationId ?? undefined,
            customRotation: rotationId === CUSTOM_ROTATION_ID && customRotation.length ? customRotation : undefined,
            forcedSpells: forcedSpells.length ? forcedSpells : undefined,
            forcedStage2: forcedStage2.length ? forcedStage2 : undefined,
            forcedRevelations: forcedRevelations.length ? forcedRevelations : undefined,
            minVessels: minVessels ? Math.min(minVessels, wheel.vessels.length) : undefined,
            autoAttackPct: autoAttack ?? undefined,
            excludedSpells: excludedSpells.length ? excludedSpells : undefined,
            spellTargets: mode === 'hunt' && Object.keys(spellTargets).length ? spellTargets : undefined,
            stances: stance === null ? undefined : stanceNames(stance),
            weapons: deferredWeapons.weapons.length ? deferredWeapons.weapons : undefined,
            suggestWeapons: deferredWeapons.weapons.length && deferredWeapons.suggest ? true : undefined,
            gear: gearRequest,
            charms: deferredGear.charms.length ? deferredGear.charms : undefined,
            consumables: deferredGear.consumables,
            compareWith: deferredCompare,
          }
        : null,
    [searchMode, deferredCompare, deferred.vocation, points, deferredSpot, deferred.priority, mode, deferredGems, character, meleeSkill, rotationId, customRotation, forcedSpells, forcedStage2, forcedRevelations, minVessels, autoAttack, wheel, excludedSpells, spellTargets, stance, deferredWeapons, gearRequest, deferredGear.charms, deferredGear.consumables],
  );
  const optimized = useOptimizer(request);
  // The shown build may lag the inputs while the worker computes; everything below follows its own vocation.
  const resultVocation = optimized.input?.vocation ?? deferred.vocation;
  const current = resultVocation === inputs.vocation;
  const resultWheel = useMemo(() => getWheel(resultVocation), [resultVocation]);
  const shown: BuildResult | null = request ? optimized.result : null;
  const weaponName = (current && shown?.weapon && getWeapon(shown.weapon.best.weaponId)?.name) || null;
  // D135: the build for a smaller pull, with the shown build valued in the same pull.
  const smallRequest = useMemo(
    () =>
      request && mode === 'hunt' && current && shown && !optimized.busy
        ? { ...request, alternatives: 0, spellTargets: smallPullTargets(request.vocation, request.spellTargets), compareWith: shown.allocation }
        : null,
    [request, mode, current, shown, optimized.busy],
  );
  const smallPull = useOptimizer(smallRequest);
  const small = smallRequest && smallPull.input?.compareWith === shown?.allocation && smallPullWins(smallPull.result) ? smallPull.result : null;
  const busy = optimized.busy || inputs !== deferred || compareWith !== deferredCompare ||
    gems !== deferredGems || gear !== deferredGear || weaponPrefs !== deferredWeapons || spellPrefs !== deferredPrefs;
  const comparison = current && compareWith && optimized.input?.compareWith === compareWith ? shown?.comparison : undefined;
  const previewSmall = preview === 'small' && !!small;
  const previewOwn = preview === 'own' && !!comparison;
  const viewed = previewSmall ? small : previewOwn ? comparison : shown;
  const emptyVessels = useMemo(() => (shown && current ? emptyUnlockedByQuality(shown.vessels) : null), [shown, current]);

  return (
    <div className="mx-auto max-w-[1240px] px-3 pb-8 sm:px-6">
      <header className="masthead">
        <h1 className="flex items-center gap-3 font-display font-bold text-parchment-50">
          <img width="40" height="40" src="./favicon.svg" alt="" />
          {t('app.title')}
        </h1>
        <nav className="flex gap-5 text-sm font-medium text-parchment-200">
          <a href="#vocation-heading">{t('app.settings')}</a>
          <a href="#wheel-heading">{t('app.wheel')}</a>
          <a href="#rotation-heading">{t('rotation.title')}</a>
          <a href="#results-heading">{t('app.results')}</a>
          {shown && <a href="#export-heading">{t('app.export')}</a>}
        </nav>
        <LanguageSwitch className="w-20" />
      </header>

      <div className="grid gap-4 lg:grid-cols-[400px_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div className="settings min-w-0">
          <VocationPicker value={inputs.vocation} onChange={(vocation) => {
            setPreview('main');
            update({ vocation });
          }} />
          <CharacterPanel vocation={inputs.vocation} value={inputs} max={maxPoints} onChange={update} />
          <MonsterSearch value={spot} ready={monstersReady} onChange={(monsters) => {
            update({ monsters });
            // Clearing a spot restores community averages, switching vocations preserves them.
            if (!monsters.length && Object.keys(spellPrefs.targets).length) updateSpellPrefs({ targets: {} });
          }} />
          <FightContextPanel value={context} onChange={update} priority={inputs.priority} onPriorityChange={(priority) => update({ priority })} />
          <label className="flex items-center justify-between gap-2 border-b border-ink-700 px-4 py-3 text-xs">
            {t('search.mode')}
            <select className="field w-auto" value={searchMode} onChange={e => setSearchMode(e.target.value as typeof searchMode)}>
              <option value="fast">{t('search.fast')}</option>
              <option value="accurate">{t('search.accurate')}</option>
              <option value="deep">Deep Search</option>
            </select>
          </label>
          <GemsPanel vocation={inputs.vocation} gems={gems} mods={wheel.mods} emptyVessels={emptyVessels} onChange={setGems} />
          <EquipmentPanel
            key={inputs.vocation}
            vocation={inputs.vocation}
            meleeSkill={inputs.meleeSkill}
            gear={gear}
            onGear={setGear}
            worn={current ? shown?.gear : undefined}
            weaponName={weaponName}
            weapons={weaponPrefs}
            onWeapons={setWeaponPrefs}
            charmPicks={current ? shown?.charms : undefined}
          />
          <div className="space-y-2 py-4">
            <ResetButton vocation={inputs.vocation} onReset={onReset} />
            <DebugCopy input={request} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel
            title={t('app.wheelTitle', { vocation: VOCATION_LABELS[resultVocation] })}
            headingId="wheel-heading"
            className="wheel-panel"
            aside={<span role="status" className="text-sm font-medium tabular-nums text-gold-300">
              {busy ? t('app.busy') : t('wheel.pointsUsed', { n: viewed?.pointsUsed ?? 0 })}
            </span>}
          >
            {!request && <a className="start-link" href="#character-heading">{t('app.start')}</a>}
            {viewed && 'wheelEffect' in viewed && viewed.wheelEffect && (
              <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-parchment-300">
                <span>{t('results.damage')} <strong className="text-offense">{formatEffect(viewed.wheelEffect.dmg)}</strong></span>
                <span>{t('results.ehp')} <strong className="text-defense">{formatEffect(viewed.wheelEffect.ehp)}</strong></span>
              </div>
            )}
            {small && (
              <div role="note" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
                <span className="min-w-0 flex-1">
                  {t('smallPull.note', {
                    share: Math.round(SMALL_PULL_SHARE * 100),
                    revelations: small.revelations.filter((r) => r.stage > 0).map((r) => `${r.perk.name} ${['', 'I', 'II', 'III'][r.stage]}`).join(', ') || '-',
                    dmg: Math.round(small.comparison!.effect.dmg * 10) / 10,
                  })}
                </span>
                <button type="button" onClick={() => setPreview(previewSmall ? 'main' : 'small')} className="rounded-md border border-sky-400/50 px-2 py-0.5 font-medium text-sky-100 hover:bg-sky-500/20">
                  {t(previewSmall ? 'smallPull.back' : 'smallPull.preview')}
                </button>
              </div>
            )}
            {previewSmall && <p className="mb-2 text-center text-xs font-medium text-sky-200">{t('smallPull.previewTitle')}</p>}
            {previewOwn && (
              <p className="mb-2 text-center text-xs font-medium text-gold-300">{t('compare.ownWheel')}</p>
            )}
            <WheelChart
              wheel={resultWheel}
              result={viewed}
              vessels={viewed?.vessels}
              mods={resultWheel.mods}
            />
            {shown && gems.length === 0 && (
              <p role="note" className="mt-3 border-t border-ink-600 pt-3 text-xs text-parchment-300">
                {t('app.noGems')}{' '}
                <a href="#gems-heading" className="font-medium text-gold-300 underline hover:text-gold-200">{t('app.noGemsLink')}</a>
              </p>
            )}
          </Panel>
          <Panel title={t('rotation.title')} headingId="rotation-heading">
            <RotationPanel
              presets={presets}
              customSpells={customSpells}
              spells={forceable}
              excludable={excludable}
              targetSpells={inputs.mode === 'hunt' ? targetSpells : []}
              stanceOptions={stanceOptions}
              revelations={revelationReach}
              maxVessels={wheel.vessels.length}
              autoAttackDefault={AUTO_ATTACK_UPTIME[inputs.vocation]}
              points={points}
              requirement={requirement}
              shownVessels={current ? shown?.vessels.filter((v) => v.unlocked).length : undefined}
              value={spellPrefs}
              onChange={updateSpellPrefs}
              usage={current ? shown?.rotation : undefined}
              stances={current ? shown?.stances : undefined}
            />
          </Panel>
          {current && shown?.weapon && (
            <Panel title={t('weaponResult.title')} headingId="weapon-result-heading">
              <WeaponResultPanel
                result={shown.weapon}
                owned={optimized.input?.weapons ?? []}
                suggest={weaponPrefs.suggest}
                busy={optimized.busy}
                onSuggestChange={(suggest) => setWeaponPrefs((p) => ({ ...p, suggest }))}
                onApplyPerks={(id, perks) => setWeaponPrefs((p) => ({ ...p, weapons: p.weapons.map((w) => (w.weaponId === id ? { ...w, perks } : w)) }))}
              />
            </Panel>
          )}
          <Panel title={t(previewOwn || previewSmall ? 'app.main' : 'app.summaryTitle')} headingId="results-heading">
            {shown && !gearRequest && (
              <p role="note" className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                {t(inputs.vocation === 'monk' ? 'app.noGearMonk' : 'app.noGear')}{' '}
                <a href="#gear-heading" className="font-medium text-gold-300 underline hover:text-gold-200">{t('app.noGearLink')}</a>
              </p>
            )}
            <div aria-live="polite" aria-busy={optimized.busy} className={optimized.busy ? "opacity-70 transition-opacity" : "transition-opacity"}>
              {shown ? (
                <>
                  {searchMode === 'deep' && mode === 'hunt' && !busy && !shown.pulls && <p className="text-xs text-parchment-300">{t('pull.unavailable')}</p>}
                  <ResultsPanel result={shown} />
                </>
              ) : (
                <p className="py-6 text-center text-sm text-parchment-300">{t('app.empty')}</p>
              )}
            </div>
          </Panel>
          {shown && (
            <Panel title={t('compare.title')} headingId="compare-heading">
              <ComparePanel
                code={compareCode}
                onCode={(c) => {
                  setPreview('main');
                  setCompareCode(() => c);
                }}
                own={own}
                vocation={inputs.vocation}
                comparison={comparison}
                built={shown.combat?.built}
                showOwn={previewOwn}
                onShowOwn={(on) => setPreview(on ? 'own' : 'main')}
              />
            </Panel>
          )}
          {shown && (
            <Panel title={t('export.title')} headingId="export-heading">
              {busy ? <p role="status">{t('app.busy')}</p> : (
                <>
                  <p className="mb-2 text-sm text-gold-300">{t(previewOwn ? 'compare.ownWheel' : previewSmall ? 'smallPull.previewTitle' : 'app.main')}</p>
                  <ExportPanel key={viewed?.plannerCode} code={viewed?.plannerCode} />
                </>
              )}
            </Panel>
          )}
          {shown && (
            <Panel title={t('vessels.title')} headingId="vessels-heading">
              <VesselsPanel
                vocation={resultVocation}
                result={shown}
                mods={resultWheel.mods}
                onAddGem={current ? (rec) => setGems((all) => [...all, gemFromRecommendation(rec, all)]) : undefined}
                onUpgrade={current ? (u) => setGems((all) => setModGrade(all, u.kind, u.modId, u.toGrade)) : undefined}
                onSwap={
                  current
                    ? (s) =>
                        setGems((all) => {
                          const g = all.find((x) => x.id === s.gemId);
                          return g ? updateGem(all, { ...g, [s.slot]: { modId: s.to.modId, grade: s.to.grade } }) : all;
                        })
                    : undefined
                }
              />
            </Panel>
          )}
        </div>
      </div>

      <NotesPanel vocation={inputs.vocation} capacity={maxPoints} />

      <footer className="mt-6 text-center text-xs text-parchment-400">
        {t('app.footer')}{' '}
        <a href="./third-party-licenses.txt" className="underline hover:text-parchment-200">
          {t('app.licenses')}
        </a>
      </footer>
    </div>
  );
}

/** D101: clears every setting of the active vocation (other vocations keep theirs). */
function ResetButton({ vocation, onReset }: { vocation: Vocation; onReset: () => void }) {
  const t = useT();
  const reset = () => {
    if (!window.confirm(t('app.resetConfirm', { vocation: VOCATION_LABELS[vocation] }))) return;
    try {
      resetVocation(window.localStorage, vocation);
      // The URL mirrors the inputs; without this the old values would come back from it.
      const q = new URLSearchParams(window.location.search);
      const kept = new URLSearchParams([...q].filter(([k]) => k === 'v' || k === 'w' || k === 'o'));
      window.history.replaceState(window.history.state, '', `${window.location.pathname}?${kept.toString()}${window.location.hash}`);
    } catch {
      /* storage blocked — the remount still restores the defaults in memory */
    }
    onReset();
  };
  return (
    <div className="text-center">
      <button type="button" onClick={reset} className="text-xs text-parchment-400 underline hover:text-red-300">
        {t('app.reset', { vocation: VOCATION_LABELS[vocation] })}
      </button>
    </div>
  );
}
