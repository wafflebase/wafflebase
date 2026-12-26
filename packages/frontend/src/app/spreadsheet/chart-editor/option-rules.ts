import {
  safeWorksheetRecordKeys,
  CHART_OPTION_RULES,
  type ChartOptionRules,
} from "@wafflebase/sheets";

type Rule = ChartOptionRules[string];

const fieldsOf = (rule: Rule): ChartOptionRules =>
  "fields" in rule ? rule.fields : {};

/** The rules of the parts of a chart, which say what a field accepts. */
export const CHART_RULES: ChartOptionRules = CHART_OPTION_RULES;
export const TEXT_RULES = fieldsOf(CHART_OPTION_RULES.text);
export const AXIS_RULES = fieldsOf(CHART_OPTION_RULES.valueAxis);
export const LABEL_RULES = fieldsOf(CHART_OPTION_RULES.dataLabels);
export const SERIES_RULES = fieldsOf(CHART_OPTION_RULES.seriesStyles);
export const POINT_RULES = fieldsOf(SERIES_RULES.points);

export function numberRange(rule: Rule): {
  min?: number;
  max?: number;
  integer?: boolean;
} {
  return rule.kind === "number" ? rule : {};
}

export const maxLength = (rule: Rule): number | undefined =>
  rule.kind === "string" ? rule.max : undefined;

const isSet = (value: unknown): boolean =>
  value !== undefined &&
  value !== null &&
  // What is left of an object whose fields were all reset.
  !(typeof value === "object" && safeWorksheetRecordKeys(value as Record<string, unknown>).length === 0);

/**
 * A patch that puts `fields` of `options` back to automatic, or `undefined`
 * when they already are.
 */
export function resetPatch<T extends object>(
  options: T | undefined,
  fields: readonly (keyof T & string)[],
): Record<string, null> | undefined {
  const set = fields.filter((field) => options && isSet(options[field]));
  return set.length > 0
    ? Object.fromEntries(set.map((field) => [field, null]))
    : undefined;
}
