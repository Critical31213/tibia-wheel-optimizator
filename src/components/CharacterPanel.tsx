import { useId, useState } from 'react';
import { MELEE_SKILLS } from '../types';
import type { MeleeSkill, Vocation } from '../types';
import { MAX_EXTRA_POINTS, pointsForLevel } from '../lib/api';
import { useT } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { MAX_LEVEL, MAX_SKILL, VOCATION_SKILLS } from '../lib/inputState';
import type { InputState, SkillField } from '../lib/inputState';
import { clamp, formatNumber } from '../lib/labels';
import { Panel } from './Panel';
import { PerkIcon } from './PerkIcon';
import { SegmentedControl } from './SegmentedControl';

type CharacterFields = Pick<InputState, 'points' | 'level' | 'scrolls' | 'meleeSkill' | SkillField>;

interface CharacterPanelProps {
  vocation: Vocation;
  value: CharacterFields;
  /** Total wheel capacity (upper bound). */
  max: number;
  onChange: (patch: Partial<CharacterFields>) => void;
}

const skillLabel = (vocation: Vocation, field: SkillField): MessageKey =>
  field === 'mainSkill' ? (`character.mainSkill.${vocation}` as MessageKey) : `character.${field}`;

/** "" → null, else a rounded number clamped to [min, max]; NaN → undefined (ignore). */
function parseOptional(raw: string, min: number, max: number): number | null | undefined {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? clamp(Math.round(n), min, max) : undefined;
}

/** Character level (drives promotion points), extra points, manual points override, per-vocation skills and the knight trained skill. */
export function CharacterPanel({ vocation, value, max, onChange }: CharacterPanelProps) {
  const t = useT();
  const skillId = useId();
  const [text, setText] = useState(String(value.points));
  const [synced, setSynced] = useState(value.points);

  // Keep the points field in sync when the value changes from outside (level, clamp, URL).
  if (synced !== value.points) {
    setSynced(value.points);
    if (!(Number(text) === value.points && text !== '')) setText(String(value.points));
  }

  const levelPoints = value.level !== null ? pointsForLevel(value.level, value.scrolls) : null;

  const commitPoints = (raw: string) => {
    setText(raw);
    if (raw.trim() === '') return;
    const n = Number(raw);
    if (Number.isFinite(n)) onChange({ points: clamp(Math.round(n), 0, max) });
  };

  const onLevel = (raw: string) => {
    const level = parseOptional(raw, 1, MAX_LEVEL);
    if (level === undefined) return;
    onChange(level === null ? { level } : { level, points: clamp(pointsForLevel(level, value.scrolls), 0, max) });
  };

  const onScrolls = (raw: string) => {
    const scrolls = clamp(Math.round(Number(raw) || 0), 0, MAX_EXTRA_POINTS);
    onChange(
      value.level === null ? { scrolls } : { scrolls, points: clamp(pointsForLevel(value.level, scrolls), 0, max) },
    );
  };

  return (
    <Panel title={t('character.title')} step={2} headingId="character-heading">
      <div className="grid grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-xs text-parchment-300">
          {t('points.level')}
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_LEVEL}
            step={1}
            placeholder={t('points.levelPlaceholder')}
            value={value.level ?? ''}
            onChange={(e) => onLevel(e.target.value)}
            className="field tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-parchment-300">
          {t('points.extra')}
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_EXTRA_POINTS}
            step={1}
            title={t('notes.extraPoints', { points: formatNumber(max) })}
            value={value.scrolls}
            onChange={(e) => onScrolls(e.target.value)}
            className="field tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-parchment-300">
          {t('points.points')}
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={max}
            step={1}
            value={text}
            onChange={(e) => commitPoints(e.target.value)}
            onBlur={() => setText(String(value.points))}
            className="field font-semibold tabular-nums text-gold-200"
            aria-describedby={levelPoints !== null ? 'points-help' : undefined}
          />
        </label>
      </div>
      {levelPoints !== null && value.level !== null && (
        <p id="points-help" className="mt-1 text-[11px] text-parchment-400">
          {t('points.levelEquals', { level: formatNumber(value.level), points: formatNumber(levelPoints) })}
          {levelPoints > max && t('points.capped')}
          {Math.min(levelPoints, max) !== value.points && t('character.override')}
        </p>
      )}

      <fieldset className="mt-3">
        <legend className="mb-1 text-xs text-parchment-300">{t('character.skills')}</legend>
        <div className="grid grid-cols-3 gap-2">
          {VOCATION_SKILLS[vocation].map((field) => (
            <label key={field} className="flex min-w-0 flex-col gap-1 text-xs text-parchment-300">
              <span className="truncate">{t(skillLabel(vocation, field))}</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_SKILL}
                step={1}
                placeholder={t('character.auto')}
                value={value[field] ?? ''}
                onChange={(e) => {
                  const v = parseOptional(e.target.value, 0, MAX_SKILL);
                  if (v !== undefined) onChange({ [field]: v });
                }}
                className="field tabular-nums"
              />
            </label>
          ))}
        </div>
        {vocation === 'knight' && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span id={`${skillId}-melee`} className="text-xs text-parchment-300">
              {t('character.meleeSkill')}
            </span>
            <SegmentedControl<MeleeSkill | ''>
              size="sm"
              className="min-w-48"
              labelledBy={`${skillId}-melee`}
              value={value.meleeSkill ?? ''}
              onChange={(s) => onChange({ meleeSkill: s || null })}
              options={[
                { value: '', label: t('character.meleeAny') },
                ...MELEE_SKILLS.map((s) => ({
                  value: s,
                  title: t(`skill.${s}`),
                  label: (
                    <span className="flex items-center gap-1">
                      <PerkIcon perk={{ kind: 'skill', skill: s }} size={20} />
                      <span className="sr-only sm:not-sr-only">{t(`skill.${s}`)}</span>
                    </span>
                  ),
                })),
              ]}
            />
          </div>
        )}
      </fieldset>
    </Panel>
  );
}
