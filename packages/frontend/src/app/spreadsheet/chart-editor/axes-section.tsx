import type { ChartAxisOptions, ChartPatch } from "@wafflebase/sheets";
import type { SheetChart } from "@/types/worksheet";
import { chartMessages } from "../chart.messages";
import type { ChartTarget } from "../charts/chart-target";
import type { AxisControls } from "./chart-controls";
import {
  CheckField,
  Hint,
  NumberField,
  ResetButton,
  SelectField,
  TextField,
  TextFields,
} from "./fields";
import { NumberFormatFields } from "./number-format-fields";
import { AXIS_RULES, resetPatch } from "./option-rules";

// What was written by hand is not a style, so a reset leaves it.
const RESET_FIELDS = Object.keys(AXIS_RULES).filter(
  (field) => field !== "title",
) as (keyof ChartAxisOptions)[];

/** An axis of shares stores fractions and shows percentages. */
const SHARES = {
  read: (value: number | undefined) =>
    value === undefined ? undefined : Number((value * 100).toPrecision(12)),
  write: (value: number | null) =>
    value === null ? null : Number((value / 100).toPrecision(12)),
};
const AS_IS = {
  read: (value: number | undefined) => value,
  write: (value: number | null) => value,
};

export function AxesSection({
  chart,
  axes,
  scope,
  onTargetChange,
  onUpdate,
}: {
  chart: SheetChart;
  axes: AxisControls[];
  /** The one of `axes` whose options are shown. */
  scope: AxisControls;
  onTargetChange: (target: ChartTarget) => void;
  onUpdate: (patch: ChartPatch) => void;
}) {
  const t = chartMessages().editor;
  const { axis } = scope;
  const options = chart[axis];
  const unit = scope.shares ? SHARES : AS_IS;
  const [min, max] = [unit.read(options?.min), unit.read(options?.max)];
  const labelled = (name: string) => (scope.shares ? t.inPercent(name) : name);
  const isLog = scope.canLog && options?.log === true;
  const update = (patch: ChartPatch<ChartAxisOptions>) =>
    onUpdate({ [axis]: patch });

  // Charts of before have one switch for the gridlines of all axes.
  const isLegacyOff = axis === "valueAxis" && chart.showGridlines === false;
  const own = resetPatch(options, RESET_FIELDS);
  const reset =
    own || isLegacyOff
      ? {
          ...(own && { [axis]: own }),
          ...(isLegacyOff && { showGridlines: null }),
        }
      : undefined;

  return (
    <>
      <SelectField
        stacked
        label={t.applyTo}
        value={axis}
        options={axes.map((other) => ({
          value: other.axis,
          label: t.axisNames[other.side],
        }))}
        onChange={(next) => next && onTargetChange({ part: "axis", axis: next })}
      />
      <div key={axis} className="space-y-3">
        <TextField
          label={t.axisTitle}
          value={options?.title}
          rule={AXIS_RULES.title}
          onChange={(title) => update({ title })}
        />
        {scope.numeric && (
          <>
            <NumberField
              label={labelled(t.min)}
              value={min}
              rule={AXIS_RULES.min}
              check={(value) =>
                max !== undefined && value >= max ? t.minBelowMax : undefined
              }
              onChange={(value) => update({ min: unit.write(value) })}
            />
            <NumberField
              label={labelled(t.max)}
              value={max}
              rule={AXIS_RULES.max}
              check={(value) =>
                min !== undefined && value <= min ? t.maxAboveMin : undefined
              }
              onChange={(value) => update({ max: unit.write(value) })}
            />
            {!isLog && (
              <NumberField
                label={labelled(t.majorUnit)}
                value={unit.read(options?.majorUnit)}
                rule={AXIS_RULES.majorUnit}
                check={(value) => (value === 0 ? t.aboveZero : undefined)}
                onChange={(value) => update({ majorUnit: unit.write(value) })}
              />
            )}
            {scope.canLog && (
              <div>
                <CheckField
                  label={t.log}
                  checked={isLog}
                  onChange={(log) => update({ log: log ? true : null })}
                />
                {isLog && <Hint>{t.logAboveZero}</Hint>}
              </div>
            )}
          </>
        )}
        <CheckField
          label={t.reversed}
          checked={options?.reversed ?? false}
          onChange={(reversed) => update({ reversed: reversed ? true : null })}
        />
        <CheckField
          label={t.showGridlines}
          checked={options?.gridlines ?? scope.gridlines}
          onChange={(shown) =>
            update({ gridlines: shown === scope.gridlines ? null : shown })
          }
        />
        {scope.numeric && (
          <CheckField
            label={t.minorGridlines}
            checked={options?.minorGridlines ?? false}
            onChange={(minor) => update({ minorGridlines: minor ? true : null })}
          />
        )}
        <CheckField
          label={t.showAxisLabels}
          checked={options?.hideLabels !== true}
          onChange={(shown) => update({ hideLabels: shown ? null : true })}
        />
        {options?.hideLabels !== true && (
          <>
            {scope.side === "horizontal" && (
              <NumberField
                label={t.labelRotation}
                value={options?.labelRotation}
                rule={AXIS_RULES.labelRotation}
                onChange={(labelRotation) => update({ labelRotation })}
              />
            )}
            {scope.numeric && (
              <NumberFormatFields
                value={options}
                decimalsOnly={scope.shares}
                rules={AXIS_RULES}
                onChange={update}
              />
            )}
          </>
        )}
        <TextFields
          value={options?.text}
          inherited={chart.text}
          onChange={(text) => update({ text })}
        />
        <ResetButton
          patch={reset}
          label={t.resetNamed(t.axisNames[scope.side])}
          onReset={() => reset && onUpdate(reset)}
        />
      </div>
    </>
  );
}
