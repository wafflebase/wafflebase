import { useEffect, useState, type ReactNode } from 'react';
import type { ConnectorElement, Element, Frame } from '@wafflebase/slides';
import {
  IconLock,
  IconLockOpen,
  IconRotate,
  IconRotateClockwise,
} from '@tabler/icons-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  type DisplayUnit,
  degToRad,
  formatDisplay,
  getCommonValue,
  radToDeg,
  unitToPx,
} from './units';
import { formatPanelMessages } from './messages';

export type SectionKind =
  | 'shape'
  | 'image'
  | 'text-element'
  | 'connector'
  | 'group'
  | 'table'
  | 'mixed';

export interface SizePositionSectionProps {
  kind: SectionKind;
  elements: readonly Element[];
  unit: DisplayUnit;
  /** Set when kind === 'text-element' to gate the H input. */
  textAutofitMode?: 'none' | 'shrink' | 'grow';
  onCommitFrame: (ids: readonly string[], patch: Partial<Frame>) => void;
  onTranslate: (ids: readonly string[], dx: number, dy: number) => void;
  onSetUnit: (unit: DisplayUnit) => void;
  /** direction: +1 = clockwise, -1 = counter-clockwise. */
  onRotate90: (ids: readonly string[], direction: 1 | -1) => void;
  /**
   * Called instead of onCommitFrame when the user changes W or H with
   * the lock toggled on. Implementer can write per-element proportional
   * frames in one batch.
   */
  onLockedResize: (
    elements: readonly Element[],
    axis: 'w' | 'h',
    newPx: number,
  ) => void;
}

function anyEndpointAttached(els: readonly Element[]): boolean {
  return els.some(
    (el) =>
      el.type === 'connector' &&
      ((el as ConnectorElement).start.kind === 'attached' ||
        (el as ConnectorElement).end.kind === 'attached'),
  );
}

export function SizePositionSection(props: SizePositionSectionProps) {
  const t = formatPanelMessages().sizePosition;
  const { kind, elements, unit, textAutofitMode } = props;
  const ids = elements.map((el) => el.id);

  const showWH = kind !== 'connector' && kind !== 'mixed';
  const showRotation = kind !== 'connector' && kind !== 'mixed';
  const xyDisabled = kind === 'connector' && anyEndpointAttached(elements);
  const hDisabled = kind === 'text-element' && textAutofitMode === 'grow';

  const [locked, setLocked] = useState(false);
  // Reset lock state when the selection changes.
  useEffect(() => {
    setLocked(false);
  }, [elements]);

  const w = getCommonValue(elements, (el) => el.frame.w);
  const h = getCommonValue(elements, (el) => el.frame.h);
  const x = getCommonValue(elements, (el) => el.frame.x);
  const y = getCommonValue(elements, (el) => el.frame.y);
  const rotation = getCommonValue(elements, (el) => el.frame.rotation);

  return (
    <section aria-labelledby="format-size-position-label">
      <h3
        id="format-size-position-label"
        className="mb-3 text-xs font-semibold"
      >
        {t.title}
      </h3>

      {/* Rows inside a sub-group sit 8px apart; the sub-groups (size,
          position, rotation, units) step 16px so the eye reads four
          clusters rather than one long list. */}
      <div className="flex flex-col gap-4">
        {showWH && (
          <div className="space-y-2">
            <UnitInput
              label={t.width}
              valuePx={w}
              unit={unit}
              onCommit={(px) =>
                locked
                  ? props.onLockedResize(elements, 'w', px)
                  : props.onCommitFrame(ids, { w: px })
              }
            />
            <UnitInput
              label={t.height}
              valuePx={h}
              unit={unit}
              disabled={hDisabled}
              disabledTooltip={
                hDisabled
                  ? t.heightAuto
                  : undefined
              }
              onCommit={(px) =>
                locked
                  ? props.onLockedResize(elements, 'h', px)
                  : props.onCommitFrame(ids, { h: px })
              }
            />
            <IndentedRow>
              <Button
                type="button"
                size="sm"
                variant={locked ? 'secondary' : 'outline'}
                aria-label={t.lockAspect}
                aria-pressed={locked}
                onClick={() => setLocked((v) => !v)}
                className="h-7 px-2 text-xs"
              >
                {locked ? <IconLock size={14} /> : <IconLockOpen size={14} />}
                {locked ? t.locked : t.lockAspect}
              </Button>
            </IndentedRow>
          </div>
        )}

        <div className="space-y-2">
          <UnitInput
            label={t.x}
            valuePx={x}
            unit={unit}
            disabled={xyDisabled}
            disabledTooltip={
              xyDisabled ? t.detachToMove : undefined
            }
            onCommit={(px) => {
              if (x === undefined) return;
              props.onTranslate(ids, px - x, 0);
            }}
          />
          <UnitInput
            label={t.y}
            valuePx={y}
            unit={unit}
            disabled={xyDisabled}
            disabledTooltip={
              xyDisabled ? t.detachToMove : undefined
            }
            onCommit={(px) => {
              if (y === undefined) return;
              props.onTranslate(ids, 0, px - y);
            }}
          />
        </div>

        {showRotation && (
          <div className="space-y-2">
            <RotationInput
              valueRad={rotation}
              onCommit={(rad) => props.onCommitFrame(ids, { rotation: rad })}
            />
            <IndentedRow>
              {/* The two icons are mirror images, so the visible word
                  carries the direction and the name spells it out. */}
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={t.rotateCounterClockwise}
                title={t.rotateCounterClockwise}
                onClick={() => props.onRotate90(ids, -1)}
                className="h-7 px-2 text-xs"
              >
                <IconRotate size={14} aria-hidden="true" />
                {t.left}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={t.rotateClockwise}
                title={t.rotateClockwise}
                onClick={() => props.onRotate90(ids, 1)}
                className="h-7 px-2 text-xs"
              >
                <IconRotateClockwise size={14} aria-hidden="true" />
                {t.right}
              </Button>
            </IndentedRow>
          </div>
        )}

        <div className="flex items-center gap-2 text-xs">
          <span className="w-20 shrink-0">{t.units}</span>
          <RadioGroup
            className="flex items-center gap-3"
            value={unit}
            onValueChange={(value) => props.onSetUnit(value as DisplayUnit)}
          >
            <label className="inline-flex items-center gap-1">
              <RadioGroupItem value="in" aria-label={t.inches} />
              {t.inches}
            </label>
            <label className="inline-flex items-center gap-1">
              <RadioGroupItem value="cm" aria-label={t.centimeters} />
              {t.centimeters}
            </label>
          </RadioGroup>
        </div>
      </div>
    </section>
  );
}

/** Sub-row aligned under the input column (label column left empty). */
function IndentedRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0" aria-hidden="true" />
      {children}
    </div>
  );
}

interface UnitInputProps {
  label: string;
  valuePx: number | undefined;
  unit: DisplayUnit;
  disabled?: boolean;
  disabledTooltip?: string;
  onCommit: (px: number) => void;
}

export function UnitInput({
  label,
  valuePx,
  unit,
  disabled,
  disabledTooltip,
  onCommit,
}: UnitInputProps) {
  const display = valuePx === undefined ? '' : formatDisplay(valuePx, unit);
  const [draft, setDraft] = useState<string>(display);
  useEffect(() => setDraft(display), [display]);

  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-20 shrink-0">{label}</span>
      <Input
        aria-label={label}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        title={disabled ? disabledTooltip : undefined}
        value={draft}
        placeholder={valuePx === undefined ? '—' : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setDraft(display);
            (e.target as HTMLInputElement).blur();
          }
        }}
        onBlur={() => {
          if (draft === '') return; // blank → no-op
          const n = parseFloat(draft);
          if (!Number.isFinite(n)) {
            setDraft(display);
            return;
          }
          onCommit(unitToPx(n, unit));
        }}
        className="h-7 w-20 px-2 text-right md:pointer-fine:text-xs"
      />
      <span className="w-6 text-muted-foreground">{unit}</span>
    </label>
  );
}

interface RotationInputProps {
  valueRad: number | undefined;
  onCommit: (rad: number) => void;
}

function RotationInput({ valueRad, onCommit }: RotationInputProps) {
  const t = formatPanelMessages().sizePosition;
  const display = valueRad === undefined ? '' : radToDeg(valueRad).toFixed(2);
  const [draft, setDraft] = useState<string>(display);
  useEffect(() => setDraft(display), [display]);

  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-20 shrink-0">{t.rotation}</span>
      <Input
        aria-label={t.rotation}
        type="text"
        inputMode="decimal"
        value={draft}
        placeholder={valueRad === undefined ? '—' : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setDraft(display);
            (e.target as HTMLInputElement).blur();
          }
        }}
        onBlur={() => {
          if (draft === '') return;
          const n = parseFloat(draft);
          if (!Number.isFinite(n)) {
            setDraft(display);
            return;
          }
          onCommit(degToRad(n));
        }}
        className="h-7 w-20 px-2 text-right md:pointer-fine:text-xs"
      />
      <span className="w-6 text-muted-foreground">{'°'}</span>
    </label>
  );
}
