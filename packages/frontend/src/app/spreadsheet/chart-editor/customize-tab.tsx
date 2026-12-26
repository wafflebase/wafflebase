import { useEffect, useRef, type RefObject } from "react";
import {
  CHART_PALETTES,
  type ChartDataLabelOptions,
  type ChartPatch,
} from "@wafflebase/sheets";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import { chartPlottedSeries } from "../chart-utils";
import { chartMessages } from "../chart.messages";
import {
  WHOLE_CHART,
  type ChartTarget,
} from "../charts/chart-target";
import { getChartEntry } from "../charts/chart-registry";
import { AxesSection } from "./axes-section";
import { chartControls, type ChartControls } from "./chart-controls";
import {
  CheckField,
  ColorField,
  Group,
  NumberField,
  ResetButton,
  Section,
  SelectField,
  TextField,
  TextFields,
} from "./fields";
import { NumberFormatFields } from "./number-format-fields";
import { CHART_RULES, LABEL_RULES, resetPatch } from "./option-rules";
import type { EditorScope, SectionName } from "./sections";
import { SeriesSection } from "./series-section";

type FieldsProps = {
  chart: SheetChart;
  onUpdate: (patch: ChartPatch) => void;
};

/** How the chart looks, a section for each of its parts. */
export function CustomizeTab({
  root,
  chart,
  open,
  onOpenChange,
  scope,
  target,
  revealed,
  onTargetChange,
  onUpdate,
}: FieldsProps & {
  root: SpreadsheetDocument;
  open: SectionName | null;
  onOpenChange: (section: SectionName | null) => void;
  scope: EditorScope;
  target: ChartTarget;
  /** The target that was last picked on the chart, to scroll to. */
  revealed: ChartTarget | null;
  onTargetChange: (target: ChartTarget) => void;
}) {
  const t = chartMessages().editor;
  const listRef = useRef<HTMLDivElement>(null);
  useReveal(listRef, revealed, open);

  const capabilities = getChartEntry(chart.type).editorCapabilities;
  const plotted = chartPlottedSeries(root, chart);
  const controls = chartControls(
    chart,
    plotted.map(({ source }) => source),
  );
  const series =
    plotted.find(({ source }) => source === scope.series) ?? plotted[0];
  const axis =
    controls.axes.find((other) => other.axis === scope.axis) ??
    // The one of the values, which has the most to set.
    controls.axes.find((other) => other.axis === "valueAxis");

  const targetOf = (section: SectionName): ChartTarget => {
    switch (section) {
      case "series":
        return series ? { part: "series", series: series.source } : WHOLE_CHART;
      case "axes":
        return axis ? { part: "axis", axis: axis.axis } : WHOLE_CHART;
      default:
        return { part: section };
    }
  };
  const section = (name: SectionName, title: string) => ({
    name,
    title,
    open: open === name,
    onToggle: () => {
      const next = open === name ? null : name;
      onOpenChange(next);
      onTargetChange(next ? targetOf(next) : WHOLE_CHART);
    },
  });

  return (
    <div ref={listRef}>
      <Section {...section("chart", t.chart)}>
        <ChartFields chart={chart} controls={controls} onUpdate={onUpdate} />
      </Section>
      <Section {...section("title", t.titles)}>
        <TitleFields chart={chart} onUpdate={onUpdate} />
      </Section>
      <Section {...section("series", controls.isPie ? t.slices : t.series)}>
        <SeriesSection
          root={root}
          chart={chart}
          controls={controls}
          plotted={plotted}
          series={series}
          target={target}
          onTargetChange={onTargetChange}
          onUpdate={onUpdate}
        />
      </Section>
      {capabilities.axes && axis && (
        <Section {...section("axes", t.axes)}>
          <AxesSection
            chart={chart}
            axes={controls.axes}
            scope={axis}
            onTargetChange={onTargetChange}
            onUpdate={onUpdate}
          />
        </Section>
      )}
      {capabilities.legendPosition && (
        <Section {...section("legend", t.legend)}>
          <LegendFields chart={chart} controls={controls} onUpdate={onUpdate} />
        </Section>
      )}
      <Section {...section("labels", t.dataLabels)}>
        <LabelFields
          chart={chart}
          controls={controls}
          isShown={
            chart.showDataLabels === true ||
            plotted.some(
              ({ source }) => chart.seriesStyles?.[source]?.showDataLabels,
            )
          }
          onUpdate={onUpdate}
        />
      </Section>
    </div>
  );
}

/**
 * Scrolls to the options of what was picked on the chart, and keeps the head of
 * a section in sight when one above it closes.
 */
function useReveal(
  listRef: RefObject<HTMLDivElement | null>,
  revealed: ChartTarget | null,
  open: SectionName | null,
) {
  useEffect(() => {
    const list = listRef.current;
    const scroller = list?.closest<HTMLElement>("[data-chart-scroller]");
    if (!list || !scroller || !open) return;
    const name =
      revealed?.part === "point" && open === "series" ? "point" : open;
    const place = list.querySelector(`[data-chart-section="${name}"]`);
    if (!place) return;
    // Not `scrollIntoView`, which would scroll the page around the panel too.
    const view = scroller.getBoundingClientRect();
    const box = place.getBoundingClientRect();
    if (box.top < view.top || box.bottom > view.bottom) {
      scroller.scrollTop += box.top - view.top;
    }
  }, [listRef, revealed, open]);
}

const CHART_FIELDS = [
  "background",
  "colorPalette",
  "gapWidth",
  "holeSize",
  "firstAngle",
  "text",
] as const;

function ChartFields({
  chart,
  controls,
  onUpdate,
}: FieldsProps & { controls: ChartControls }) {
  const t = chartMessages().editor;
  const palette = CHART_PALETTES.find((name) => name === chart.colorPalette);
  const reset = resetPatch(chart, CHART_FIELDS);
  return (
    <>
      <ColorField
        label={t.background}
        value={chart.background}
        shown="var(--background)"
        onChange={(background) => onUpdate({ background })}
      />
      <SelectField
        label={t.colorPalette}
        value={palette ?? "default"}
        options={CHART_PALETTES.map((value) => ({
          value,
          label: t.palettes[value],
        }))}
        onChange={(next) =>
          onUpdate({ colorPalette: next === "default" ? null : next })
        }
      />
      {controls.hasBars && (
        <NumberField
          label={t.gapWidth}
          value={chart.gapWidth}
          rule={CHART_RULES.gapWidth}
          onChange={(gapWidth) => onUpdate({ gapWidth })}
        />
      )}
      {controls.donut && (
        <NumberField
          label={t.holeSize}
          value={chart.holeSize}
          rule={CHART_RULES.holeSize}
          onChange={(holeSize) => onUpdate({ holeSize })}
        />
      )}
      {controls.isPie && (
        <NumberField
          label={t.firstAngle}
          value={chart.firstAngle}
          rule={CHART_RULES.firstAngle}
          onChange={(firstAngle) => onUpdate({ firstAngle })}
        />
      )}
      <TextField
        multiline
        label={t.altText}
        value={chart.altText}
        rule={CHART_RULES.altText}
        placeholder={t.altTextHint}
        onChange={(altText) => onUpdate({ altText })}
      />
      <TextFields
        value={chart.text}
        onChange={(text) => onUpdate({ text })}
      />
      <ResetButton
        patch={reset}
        label={t.resetSection}
        onReset={() => reset && onUpdate(reset)}
      />
    </>
  );
}

function TitleFields({ chart, onUpdate }: FieldsProps) {
  const messages = chartMessages();
  const t = messages.editor;
  const reset = resetPatch(chart, ["titleText"]);
  return (
    <>
      <TextField
        label={t.chartTitle}
        value={chart.title}
        placeholder={messages.untitled}
        onChange={(title) => onUpdate({ title })}
      />
      <TextField
        label={t.subtitle}
        value={chart.subtitle}
        rule={CHART_RULES.subtitle}
        onChange={(subtitle) => onUpdate({ subtitle })}
      />
      <TextFields
        value={chart.titleText}
        inherited={chart.text}
        onChange={(titleText) => onUpdate({ titleText })}
      />
      <ResetButton
        patch={reset}
        label={t.resetSection}
        onReset={() => reset && onUpdate(reset)}
      />
    </>
  );
}

function LegendFields({
  chart,
  controls,
  onUpdate,
}: FieldsProps & { controls: ChartControls }) {
  const t = chartMessages().editor;
  const automatic = controls.isPie ? "right" : "bottom";
  const position = chart.legendPosition ?? automatic;
  const reset = resetPatch(chart, ["legendPosition", "legendText"]);
  return (
    <>
      <SelectField
        label={t.position}
        value={position}
        options={(["top", "bottom", "right", "left", "none"] as const).map(
          (value) => ({ value, label: t.legendPositions[value] }),
        )}
        onChange={(next) =>
          onUpdate({ legendPosition: next === automatic ? null : next })
        }
      />
      {position !== "none" && (
        <TextFields
          value={chart.legendText}
          inherited={chart.text}
          onChange={(legendText) => onUpdate({ legendText })}
        />
      )}
      <ResetButton
        patch={reset}
        label={t.resetSection}
        onReset={() => reset && onUpdate(reset)}
      />
    </>
  );
}

type LabelContent = NonNullable<ChartDataLabelOptions["content"]>[number];

function LabelFields({
  chart,
  controls,
  isShown,
  onUpdate,
}: FieldsProps & { controls: ChartControls; isShown: boolean }) {
  const t = chartMessages().editor;
  const labels = chart.dataLabels;
  const update = (patch: ChartPatch<ChartDataLabelOptions>) =>
    onUpdate({ dataLabels: patch });
  const automatic: LabelContent = controls.isPie ? "percent" : "value";
  const offered: readonly LabelContent[] = controls.labelContents;
  // `content` of another chart type can hold what this one does not offer.
  const written = offered.filter((part) => labels?.content?.includes(part));
  const content = new Set(written.length > 0 ? written : [automatic]);
  const toggleContent = (part: LabelContent, enabled: boolean) => {
    const next = new Set(content);
    if (enabled) next.add(part);
    else next.delete(part);
    const isAutomatic = next.size === 1 && next.has(automatic);
    update({
      content: isAutomatic ? null : offered.filter((other) => next.has(other)),
    });
  };
  const reset = resetPatch(chart, ["showDataLabels", "dataLabels"]);
  return (
    <>
      <CheckField
        label={t.showDataLabels}
        checked={chart.showDataLabels ?? false}
        onChange={(shown) => onUpdate({ showDataLabels: shown ? true : null })}
      />
      {isShown && (
        <>
          {controls.labelPositions.length > 0 && (
            <SelectField
              label={t.position}
              value={labels?.position}
              auto={t.auto}
              options={controls.labelPositions.map((value) => ({
                value,
                label: t.labelPositions[value],
              }))}
              onChange={(position) => update({ position })}
            />
          )}
          <Group title={t.content}>
            {offered.map((part) => (
              <CheckField
                key={part}
                label={t.labelContents[part]}
                checked={content.has(part)}
                // Labels that say nothing are turned off above.
                disabled={content.size === 1 && content.has(part)}
                onChange={(enabled) => toggleContent(part, enabled)}
              />
            ))}
          </Group>
          {(content.has("value") || content.has("percent")) && (
            <NumberFormatFields
              value={labels}
              rules={LABEL_RULES}
              decimalsOnly={!content.has("value")}
              onChange={update}
            />
          )}
          <TextFields
            value={labels?.text}
            inherited={chart.text}
            onChange={(text) => update({ text })}
          />
        </>
      )}
      <ResetButton
        patch={reset}
        label={t.resetSection}
        onReset={() => reset && onUpdate(reset)}
      />
    </>
  );
}
