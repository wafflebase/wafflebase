import { IconX } from "@tabler/icons-react";
import {
  CHART_DASHES,
  CHART_ERROR_BARS,
  CHART_MARKERS,
  CHART_TRENDLINES,
  type ChartPatch,
  type ChartPointStyle,
  type ChartSeriesStyle,
} from "@wafflebase/sheets";
import { Button } from "@/components/ui/button";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import { chartPlottedPoints } from "../chart-utils";
import { chartMessages } from "../chart.messages";
import type { ChartTarget } from "../charts/chart-target";
import type { ChartControls } from "./chart-controls";
import {
  CheckField,
  ColorField,
  Group,
  Hint,
  NumberField,
  ResetButton,
  SelectField,
} from "./fields";
import { focusSection } from "./focus-section";
import { POINT_RULES, resetPatch, SERIES_RULES } from "./option-rules";

type Plotted = { source: string; label: string; color: string };

/** More would make the list slow; the rest can be clicked on the chart. */
const MAX_LISTED_POINTS = 300;

// `colorIndex` stays: it holds the automatic color, which has to stay too.
const RESET_FIELDS = Object.keys(SERIES_RULES).filter(
  (field) => field !== "colorIndex",
) as (keyof ChartSeriesStyle)[];

export function SeriesSection({
  root,
  chart,
  controls,
  plotted,
  series,
  target,
  onTargetChange,
  onUpdate,
}: {
  root: SpreadsheetDocument;
  chart: SheetChart;
  controls: ChartControls;
  plotted: Plotted[];
  /** The one of `plotted` whose options are shown. */
  series: Plotted | undefined;
  target: ChartTarget;
  onTargetChange: (target: ChartTarget) => void;
  onUpdate: (patch: ChartPatch) => void;
}) {
  const t = chartMessages().editor;
  if (!series) return <Hint>{t.nothingPlotted}</Hint>;

  const { source, label } = series;
  const style = chart.seriesStyles?.[source];
  const can = controls.series(source);
  const update = (patch: ChartPatch<ChartSeriesStyle>) =>
    onUpdate({ seriesStyles: { [source]: patch } });
  const reset = resetPatch(style, RESET_FIELDS);

  const setColumn = (
    field: "lineColumns" | "rightAxisColumns",
    enabled: boolean,
  ) => {
    // What is drawn now, and what is kept of series that are not selected.
    const drawn = field === "lineColumns" ? controls.lines : controls.rightAxis;
    const kept = Array.from(chart[field] ?? []).filter(
      (column) => !plotted.some((other) => other.source === column),
    );
    const next = new Set([...kept, ...drawn]);
    if (enabled) next.add(source);
    else next.delete(source);
    onUpdate({ [field]: [...next] });
  };

  return (
    <>
      {!controls.isPie && (
        <SelectField
          stacked
          label={t.applyTo}
          value={source}
          options={plotted.map((other) => ({
            value: other.source,
            label: other.label,
          }))}
          onChange={(next) =>
            next && onTargetChange({ part: "series", series: next })
          }
        />
      )}
      {/* Another series is other fields: a draft must not move over to it. */}
      <div key={source} className="space-y-3">
        {!controls.isPie && (
          <ColorField
            label={t.color}
            value={style?.color}
            shown={series.color}
            onChange={(color) => update({ color })}
          />
        )}
        {can.canSwitch && (
          <SelectField
            label={t.showAs}
            ariaLabel={t.seriesAs(label)}
            value={can.isLine ? "line" : "bars"}
            options={[
              { value: "bars", label: t.asBars },
              { value: "line", label: t.asLine },
            ]}
            onChange={(as) => setColumn("lineColumns", as === "line")}
          />
        )}
        {(can.rightAxis === "offered" || can.rightAxis === "last") && (
          <div>
            <CheckField
              label={t.rightAxis}
              ariaLabel={t.rightAxisFor(label)}
              checked={can.isRight}
              disabled={can.rightAxis === "last"}
              onChange={(enabled) => setColumn("rightAxisColumns", enabled)}
            />
            {can.rightAxis === "last" && <Hint>{t.oneOnLeft}</Hint>}
          </div>
        )}
        {can.line && (
          <>
            <NumberField
              label={t.lineWidth}
              value={style?.lineWidth}
              rule={SERIES_RULES.lineWidth}
              onChange={(lineWidth) => update({ lineWidth })}
            />
            <SelectField
              label={t.dash}
              value={style?.dash ?? "solid"}
              options={CHART_DASHES.map((value) => ({
                value,
                label: t.dashes[value],
              }))}
              onChange={(dash) => update({ dash: dash === "solid" ? null : dash })}
            />
          </>
        )}
        {can.markers && (
          <>
            <SelectField
              label={t.marker}
              value={style?.marker}
              auto={t.auto}
              options={CHART_MARKERS.filter(
                (value) =>
                  value !== "none" ||
                  style?.marker === "none" ||
                  // Without its dots, nothing would be left of the series.
                  chart.type !== "scatter" ||
                  style?.trendline,
              ).map((value) => ({
                value,
                label: t.markers[value],
              }))}
              onChange={(marker) => update({ marker })}
            />
            {style?.marker !== "none" && (
              <NumberField
                label={t.markerSize}
                value={style?.markerSize}
                rule={SERIES_RULES.markerSize}
                onChange={(markerSize) => update({ markerSize })}
              />
            )}
          </>
        )}
        {can.smooth && (
          <CheckField
            label={t.smooth}
            checked={style?.smooth ?? false}
            onChange={(smooth) => update({ smooth: smooth ? true : null })}
          />
        )}
        {!controls.isPie && (
          <CheckField
            label={t.showDataLabels}
            checked={style?.showDataLabels ?? chart.showDataLabels ?? false}
            onChange={(shown) =>
              update({
                showDataLabels:
                  shown === (chart.showDataLabels ?? false) ? null : shown,
              })
            }
          />
        )}

        {can.trendline && (
          <TrendlineFields style={style} onChange={update} />
        )}
        {can.errorBars && (
          <>
            <SelectField
              label={t.errorBars}
              value={style?.errorBars}
              auto={t.none}
              options={CHART_ERROR_BARS.map((value) => ({
                value,
                label: t.errorBarKinds[value],
              }))}
              // The amount of one kind means nothing to another.
              onChange={(errorBars) => update({ errorBars, errorValue: null })}
            />
            {style?.errorBars && style.errorBars !== "stdErr" && (
              <NumberField
                label={t.errorValues[style.errorBars]}
                value={style.errorValue}
                rule={SERIES_RULES.errorValue}
                onChange={(errorValue) => update({ errorValue })}
              />
            )}
          </>
        )}
        <PointFields
          root={root}
          chart={chart}
          source={source}
          isPie={controls.isPie}
          target={target}
          onTargetChange={onTargetChange}
          onChange={(points) => update({ points })}
        />
        <ResetButton
          patch={reset}
          label={controls.isPie ? t.resetSection : t.resetNamed(label)}
          onReset={() => reset && update(reset)}
        />
      </div>
    </>
  );
}

function TrendlineFields({
  style,
  onChange,
}: {
  style: ChartSeriesStyle | undefined;
  onChange: (patch: ChartPatch<ChartSeriesStyle>) => void;
}) {
  const t = chartMessages().editor;
  const kind = style?.trendline;
  return (
    <>
      <SelectField
        label={t.trendline}
        value={kind}
        auto={t.none}
        options={CHART_TRENDLINES.map((value) => ({
          value,
          label: t.trendlines[value],
        }))}
        onChange={(trendline) => onChange({ trendline })}
      />
      {kind === "poly" && (
        <NumberField
          label={t.trendlineOrder}
          value={style?.trendlineOrder}
          rule={SERIES_RULES.trendlineOrder}
          onChange={(trendlineOrder) => onChange({ trendlineOrder })}
        />
      )}
      {kind === "movingAvg" && (
        <NumberField
          label={t.trendlinePeriod}
          value={style?.trendlinePeriod}
          rule={SERIES_RULES.trendlinePeriod}
          onChange={(trendlinePeriod) => onChange({ trendlinePeriod })}
        />
      )}
      {/* A moving average follows the values and has no equation. */}
      {kind && kind !== "movingAvg" && (
        <>
          <CheckField
            label={t.trendlineEquation}
            checked={style?.trendlineEquation ?? false}
            onChange={(next) => onChange({ trendlineEquation: next ? true : null })}
          />
          <CheckField
            label={t.trendlineRSquared}
            checked={style?.trendlineRSquared ?? false}
            onChange={(next) => onChange({ trendlineRSquared: next ? true : null })}
          />
        </>
      )}
    </>
  );
}

/** The category a point key was made from, for one that is not drawn now. */
function categoryOf(key: string): string {
  try {
    return decodeURIComponent(key.slice(2));
  } catch {
    return key.slice(2);
  }
}

function PointFields({
  root,
  chart,
  source,
  isPie,
  target,
  onTargetChange,
  onChange,
}: {
  root: SpreadsheetDocument;
  chart: SheetChart;
  source: string;
  isPie: boolean;
  target: ChartTarget;
  onTargetChange: (target: ChartTarget) => void;
  onChange: (points: Record<string, ChartPatch<ChartPointStyle> | null>) => void;
}) {
  const t = chartMessages().editor;
  const styles = chart.seriesStyles?.[source]?.points;
  // Categories of the same name share a key, and a style.
  const byKey = new Map(
    chartPlottedPoints(root, chart, source).map((point) => [point.key, point]),
  );
  const chosen =
    target.part === "point" && target.series === source ? target : undefined;
  const listed = [...byKey.values()].slice(0, MAX_LISTED_POINTS);
  if (chosen && !listed.some(({ key }) => key === chosen.point)) {
    listed.unshift({ key: chosen.point, label: chosen.label });
  }
  const choose = (point: string, label: string) =>
    onTargetChange({ part: "point", series: source, point, label });

  const style = chosen && styles?.[chosen.point];
  const overrides = Object.entries(styles ?? {}).filter(
    ([, own]) => own.color !== undefined || own.explode !== undefined,
  );
  return (
    <Group title={t.points} data-chart-section="point">
      <SelectField
        stacked
        label={isPie ? t.slice : t.point}
        placeholder={isPie ? t.chooseSlice : t.choosePoint}
        value={chosen?.point}
        options={listed.map(({ key, label }) => ({ value: key, label }))}
        onChange={(key) =>
          key &&
          choose(key, listed.find((p) => p.key === key)?.label ?? categoryOf(key))
        }
      />
      {byKey.size > MAX_LISTED_POINTS && <Hint>{t.morePoints}</Hint>}
      {chosen && (
        <div key={chosen.point} className="space-y-3">
          <ColorField
            label={t.pointColor}
            value={style?.color}
            shown={byKey.get(chosen.point)?.color}
            onChange={(color) => onChange({ [chosen.point]: { color } })}
          />
          {isPie && (
            <NumberField
              label={t.explode}
              value={style?.explode}
              rule={POINT_RULES.explode}
              onChange={(explode) => onChange({ [chosen.point]: { explode } })}
            />
          )}
        </div>
      )}
      {overrides.length > 0 && (
        <ul className="space-y-1" aria-label={t.styledPoints}>
          {overrides.map(([key, own]) => {
            const label = byKey.get(key)?.label ?? categoryOf(key);
            return (
              <li key={key} className="flex items-center gap-1">
                <button
                  type="button"
                  className="focus-visible:ring-ring/50 flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-[3px] pointer-coarse:min-h-11"
                  aria-label={t.editPoint(label)}
                  aria-current={key === chosen?.point}
                  onClick={() => choose(key, label)}
                >
                  <span
                    className="size-4 shrink-0 rounded-sm border"
                    style={{ backgroundColor: own.color ?? byKey.get(key)?.color }}
                  />
                  <span className="truncate">{label}</span>
                </button>
                <Button
                  type="button"
                  variant="ghost"
                  className="size-7 p-0 text-muted-foreground has-[>svg]:px-0 pointer-coarse:size-11"
                  aria-label={t.removePoint(label)}
                  title={t.removePoint(label)}
                  onClick={(event) => {
                    focusSection(event);
                    onChange({ [key]: null });
                  }}
                >
                  <IconX size={14} />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Group>
  );
}
