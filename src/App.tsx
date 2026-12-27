import { useDeferredValue, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useOptimizer } from './hooks/useOptimizer';
import { CharacterPanel } from './components/CharacterPanel';
import { EquipmentPanel } from './components/EquipmentPanel';
import { DebugCopy } from './components/DebugCopy';
import { ExportActions } from './components/ExportActions';
import { FightContextPanel } from './components/FightContextPanel';
import { GemsPanel } from './components/GemsPanel';
import { LanguageSwitch } from './components/LanguageSwitch';
import { MonsterSearch } from './components/MonsterSearch';
import { NotesPanel } from './components/NotesPanel';
import { Panel } from './components/Panel';
import { ResultsPanel } from './components/ResultsPanel';
import { ComparePanel } from './components/ComparePanel';
import { parseOwnWheel } from './lib/compare';
import { RotationPanel, RotationUsagePanel } from './components/RotationPanel';
import { SegmentedControl } from './components/SegmentedControl';
import { Tabs, type TabItem } from './components/Tabs';
import { SpellUsagePanel } from './components/SpellUsagePanel';
import { VesselsPanel } from './components/VesselsPanel';
import { VocationPicker } from './components/VocationPicker';
import { WeaponResultPanel } from './components/WeaponResultPanel';
import { WheelChart } from './components/WheelChart';
import { usePersistentCompareCode, usePersistentGear, usePersistentGems, usePersistentWeapons } from './hooks/usePerVocationStorage';
import { gemFromRecommendation, setModGrade, updateGem } from './lib/gems';
import { usePersistentInputs } from './hooks/usePersistentInputs';
import { usePersistentSpellPrefs } from './hooks/usePersistentSpellPrefs';
import { engineText, useT } from './i18n';
import { CUSTOM_ROTATION_ID } from './types';
import { getCustomRotationSpells, getExcludableSpells, getWeapon, getForceableSpells, getMonsterById, getRotationPresets, getStanceOptions, getTargetSpells, getWheel, requirementPoints, revelationOptions, useMonsterData } from './lib/api';
import { EMPTY_SPELL_PREFS, rotationName, stanceNames } from './lib/spellPrefs';
import { characterOf, contextOf } from './lib/inputState';
import { gearInput } from './lib/gear';
import { resolveMonsters } from './lib/monsters';
import { emptyUnlockedByQuality } from './lib/vessels';
import { SMALL_PULL_SHARE, smallPullTargets, smallPullWins } from './lib/smallPull';
import { cx, formatDateTime, VOCATION_LABELS } from './lib/labels';
import { APP_VERSION } from './lib/version';
import { resetVocation } from './lib/inputStorage';
import type { OptimizerResult, Vocation } from './types';
import { AUTO_ATTACK_UPTIME } from './data/character';

/** D101: a reset remounts the optimizer, so every per-vocation hook reads its (now empty) storage again. */
export default function App() {
  const [epoch, setEpoch] = useState(0);
  return <Optimizer key={epoch} onReset={() => setEpoch((e) => e + 1)} />;
}

/** Wheel on the chart: `alt:` is followed by the planner code of an alternative. */
type Preview = 'main' | 'small' | 'own' | `alt:${string}`;
type Section = 'rotation' | 'gems' | 'gear';
type Tab = 'gems' | 'build' | 'weapon' | 'compare';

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
  const [preview, setPreview] = useState<Preview>('main');
  const [sections, setSections] = useState<Record<Section, boolean>>({ rotation: false, gems: false, gear: false });
  const [tab, setTab] = useState<Tab>('gems');
  // Below the two-column breakpoint one side shows at a time.
  const [view, setView] = useState<'settings' | 'wheel'>(inputs.points > 0 ? 'wheel' : 'settings');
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
            alternatives: mode === 'hunt' ? 3 : 0,
            searchMode: 'deep' as const,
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
    [deferredCompare, deferred.vocation, points, deferredSpot, deferred.priority, mode, deferredGems, character, meleeSkill, rotationId, customRotation, forcedSpells, forcedStage2, forcedRevelations, minVessels, autoAttack, wheel, excludedSpells, spellTargets, stance, deferredWeapons, gearRequest, deferredGear.charms, deferredGear.consumables],
  );
  const optimized = useOptimizer(request);
  // The shown build may lag the inputs while the worker computes; everything below follows its own vocation.
  const resultVocation = optimized.input?.vocation ?? deferred.vocation;
  const current = resultVocation === inputs.vocation;
  const resultWheel = useMemo(() => getWheel(resultVocation), [resultVocation]);
  const shown: OptimizerResult | null = request ? optimized.result : null;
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
  const previewAlt = shown?.alternatives?.find((a) => preview === `alt:${a.result.plannerCode}`);
  const viewed = previewSmall ? small : previewOwn ? comparison : (previewAlt?.result ?? shown);
  const previewTitle = previewSmall
    ? t('smallPull.previewTitle')
    : previewOwn
      ? t('compare.ownWheel')
      : previewAlt && t('alternatives.preview', { name: engineText(t, previewAlt.labelMsg, previewAlt.label) });
  // D176: an alternative or the small-pull build can use another rotation than the main wheel; the own wheel is valued with the main one (D89).
  const viewedBuild = previewSmall ? small : (previewAlt?.result ?? shown);
  const viewedRotation = viewedBuild?.rotation;
  const viewAlternative = (code: string | null) => {
    flushSync(() => setPreview(code ? `alt:${code}` : 'main'));
    if (code) document.getElementById('wheel-heading')?.scrollIntoView();
  };
  const emptyVessels = useMemo(() => (shown && current ? emptyUnlockedByQuality(shown.vessels) : null), [shown, current]);

  /** Shows a settings section: switches the narrow-screen view, opens the section and scrolls to it. */
  const goTo = (id: Section | 'character') => {
    flushSync(() => {
      setView('settings');
      if (id !== 'character') setSections((s) => ({ ...s, [id]: true }));
    });
    document.getElementById(`${id}-heading`)?.scrollIntoView();
  };
  const collapse = (id: Section, summary: string) => ({
    open: sections[id],
    onToggle: () => setSections((s) => ({ ...s, [id]: !s[id] })),
    summary,
  });
  const added = (n: number) => (n ? t('section.added', { n }) : t('section.none'));
  const rotationChanged = (Object.keys(EMPTY_SPELL_PREFS) as (keyof typeof EMPTY_SPELL_PREFS)[]).some((k) => JSON.stringify(spellPrefs[k]) !== JSON.stringify(EMPTY_SPELL_PREFS[k]));
  const gearCount = Object.values(gear.pieces).reduce((n, p) => n + (p?.length ?? 0), 0) + weaponPrefs.weapons.length + gear.charms.length + (gear.consumables?.length ?? 0);

  const tabs: TabItem<Tab>[] | null = shown && [
    {
      id: 'gems',
      label: t('app.tabGems'),
      help: t('help.vessels'),
      content: (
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
      ),
    },
    {
      id: 'build',
      label: t('app.tabBuild'),
      help: t('help.results'),
      content: (
        <>
          {previewTitle && <p className="mb-2 text-sm text-parchment-300">{t('app.numbersOfMain')}</p>}
          <div aria-live="polite" aria-busy={optimized.busy} className={cx('transition-opacity', optimized.stale && 'opacity-70')}>
            <ResultsPanel
              result={shown}
              viewed={previewAlt?.result.plannerCode}
              onView={viewAlternative}
              rotation={current && viewedRotation && (
                <RotationUsagePanel
                  presets={presets}
                  // The small-pull build is counted with fewer targets than the player's, so they are not editable there.
                  targetSpells={inputs.mode === 'hunt' && !previewSmall ? targetSpells : []}
                  previewed={previewTitle || undefined}
                  autoAttackDefault={AUTO_ATTACK_UPTIME[inputs.vocation]}
                  value={spellPrefs}
                  onChange={updateSpellPrefs}
                  usage={viewedRotation}
                  stances={viewedBuild.stances}
                />
              )}
            />
            <SpellUsagePanel spells={(viewedBuild ?? shown).spells} />
            {mode === 'hunt' && !busy && !shown.pulls && <p className="mt-2 text-xs text-parchment-300">{t('pull.unavailable')}</p>}
          </div>
        </>
      ),
    },
    ...(current && shown.weapon
      ? [{
          id: 'weapon' as const,
          label: t('weaponResult.title'),
          help: t('help.weapon-result'),
          content: (
            <WeaponResultPanel
              result={shown.weapon}
              owned={optimized.input?.weapons ?? []}
              suggest={weaponPrefs.suggest}
              busy={optimized.busy}
              onSuggestChange={(suggest) => setWeaponPrefs((p) => ({ ...p, suggest }))}
              onApplyPerks={(id, perks) => setWeaponPrefs((p) => ({ ...p, weapons: p.weapons.map((w) => (w.weaponId === id ? { ...w, perks } : w)) }))}
            />
          ),
        }]
      : []),
    {
      id: 'compare',
      label: t('app.tabCompare'),
      help: t('help.compare'),
      content: (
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
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-[1240px] px-3 pb-24 sm:px-6 lg:pb-8">
      <header className="masthead">
        <h1 className="flex items-center gap-3 font-display font-bold text-parchment-50">
          <img width="40" height="40" src="./favicon.svg" alt="" />
          {t('app.title')}
        </h1>
        <LanguageSwitch className="w-20" />
      </header>

      <div className="grid gap-4 lg:grid-cols-[400px_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div className={cx('settings min-w-0', view !== 'settings' && 'max-lg:hidden')}>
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
          <Panel title={t('rotation.title')} headingId="rotation-heading" collapse={collapse('rotation', t(rotationChanged ? 'section.changed' : 'section.auto'))}>
            <RotationPanel
              presets={presets}
              customSpells={customSpells}
              spells={forceable}
              excludable={excludable}
              stanceOptions={stanceOptions}
              revelations={revelationReach}
              maxVessels={wheel.vessels.length}
              points={points}
              requirement={requirement}
              shownVessels={current ? shown?.vessels.filter((v) => v.unlocked).length : undefined}
              value={spellPrefs}
              onChange={updateSpellPrefs}
            />
          </Panel>
          <GemsPanel vocation={inputs.vocation} gems={gems} mods={wheel.mods} emptyVessels={emptyVessels} onChange={setGems} collapse={collapse('gems', added(gems.length))} />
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
            collapse={collapse('gear', added(gearCount))}
          />
          <div className="space-y-2 py-4">
            <ResetButton vocation={inputs.vocation} onReset={onReset} />
            <DebugCopy input={request} />
          </div>
        </div>

        <div className={cx('flex min-w-0 flex-col gap-4', view !== 'wheel' && 'max-lg:hidden')}>
          <Panel
            title={t('app.wheelTitle', { vocation: VOCATION_LABELS[resultVocation] })}
            headingId="wheel-heading"
            className="wheel-panel"
            aside={<span role="status" className="text-sm font-medium tabular-nums text-gold-300">
              {busy ? t('app.busy') : t('wheel.pointsUsed', { n: viewed?.pointsUsed ?? 0 })}
            </span>}
          >
            {!request && <button type="button" className="start-link text-left" onClick={() => goTo('character')}>{t('app.start')}</button>}
            {shown && <div className="mb-4"><ExportActions code={viewed?.plannerCode} busy={busy} /></div>}
            {previewTitle && (
              <div role="note" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-select-700 px-3 py-2 text-sm text-select-200">
                <span className="min-w-0 flex-1">
                  {previewTitle}
                  {viewedRotation && <span className="block text-xs">{t('rotation.select')}: {rotationName(t, viewedRotation, presets)}</span>}
                </span>
                <button type="button" onClick={() => setPreview('main')} className="font-medium underline hover:text-parchment-50">{t('smallPull.back')}</button>
              </div>
            )}
            {small && !previewTitle && (
              <div role="note" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
                <span className="min-w-0 flex-1">
                  {t('smallPull.note', {
                    share: Math.round(SMALL_PULL_SHARE * 100),
                    revelations: small.revelations.filter((r) => r.stage > 0).map((r) => `${r.perk.name} ${['', 'I', 'II', 'III'][r.stage]}`).join(', ') || '-',
                    dmg: Math.round(small.comparison!.effect.dmg * 10) / 10,
                  })}
                </span>
                <button type="button" onClick={() => setPreview('small')} className="rounded-md border border-sky-400/50 px-2 py-0.5 font-medium text-sky-100 hover:bg-sky-500/20">
                  {t('smallPull.preview')}
                </button>
              </div>
            )}
            <WheelChart
              wheel={resultWheel}
              result={viewed}
              vessels={viewed?.vessels}
              mods={resultWheel.mods}
            />
            {shown && (gems.length === 0 || !gearRequest) && (
              <div role="note" className="mt-3 border-t border-ink-600 pt-3 text-sm text-parchment-200">
                <p>{t('app.missing')}</p>
                <ul className="mt-1 space-y-1">
                  {gems.length === 0 && (
                    <li>{t('app.noGems')} <button type="button" onClick={() => goTo('gems')} className="text-link">{t('app.noGemsLink')}</button></li>
                  )}
                  {!gearRequest && (
                    <li>{t(inputs.vocation === 'monk' ? 'app.noGearMonk' : 'app.noGear')} <button type="button" onClick={() => goTo('gear')} className="text-link">{t('app.noGearLink')}</button></li>
                  )}
                </ul>
              </div>
            )}
          </Panel>
          {tabs && <Tabs items={tabs} value={tab} onChange={setTab} label={t('app.details')} />}
        </div>
      </div>

      <div className="mobile-bar">
        <SegmentedControl
          label={t('app.view')}
          value={view}
          onChange={(v) => {
            setView(v);
            window.scrollTo(0, 0);
          }}
          options={[{ value: 'settings', label: t('app.settings') }, { value: 'wheel', label: t('app.wheel') }]}
          className="flex-1"
        />
        {shown && <ExportActions code={viewed?.plannerCode} busy={busy} compact />}
      </div>

      <NotesPanel vocation={inputs.vocation} capacity={maxPoints} />

      <footer className="mt-6 text-center text-xs text-parchment-400">
        {t('app.footer')}{' '}
        <a href="./third-party-licenses.txt" className="underline hover:text-parchment-200">
          {t('app.licenses')}
        </a>
        <span className="mt-1 block text-parchment-300">
          {APP_VERSION ? t('app.version', { number: APP_VERSION.number, date: formatDateTime(APP_VERSION.builtAt), commit: APP_VERSION.commit }) : t('app.versionLocal')}
        </span>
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
