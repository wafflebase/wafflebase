import {
  CHART_NUMBER_FORMATS,
  type ChartAxisOptions,
  type ChartOptionRules,
} from "@wafflebase/sheets";
import { getLocale } from "@wafflebase/core/i18n";
import { chartMessages } from "../chart.messages";
import { NumberField, SelectField } from "./fields";

type NumberFormat = Pick<ChartAxisOptions, "numberFormat" | "decimals" | "currency">;

const CURRENCIES = [
  "USD", "EUR", "GBP", "JPY", "CNY", "KRW", "INR", "AUD", "CAD", "CHF", "HKD",
  "SGD", "TWD", "NZD", "SEK", "NOK", "DKK", "PLN", "CZK", "BRL", "MXN", "TRY",
  "ILS", "THB", "VND", "IDR", "PHP", "MYR", "ZAR", "AED",
];

function currencyName(code: string): string {
  try {
    const name = new Intl.DisplayNames(getLocale(), { type: "currency" }).of(code);
    return name && name !== code ? `${code} · ${name}` : code;
  } catch {
    return code;
  }
}

/** How the numbers of an axis or of data labels are written. */
export function NumberFormatFields({
  value,
  rules,
  decimalsOnly = false,
  onChange,
}: {
  value: NumberFormat | undefined;
  rules: ChartOptionRules;
  /** They are shares, which are percentages whatever the format says. */
  decimalsOnly?: boolean;
  onChange: (patch: { [K in keyof NumberFormat]?: NumberFormat[K] | null }) => void;
}) {
  const t = chartMessages().editor;
  const format = decimalsOnly ? undefined : value?.numberFormat;
  const currency = value?.currency;
  return (
    <>
      {!decimalsOnly && (
        <SelectField
          label={t.numberFormat}
          value={format}
          auto={t.fromCells}
          options={CHART_NUMBER_FORMATS.map((kind) => ({
            value: kind,
            label: t.numberFormats[kind],
          }))}
          onChange={(numberFormat) => onChange({ numberFormat })}
        />
      )}
      {format === "currency" && (
        <SelectField
          label={t.currency}
          value={currency}
          auto={t.auto}
          options={[
            ...(currency && !CURRENCIES.includes(currency) ? [currency] : []),
            ...CURRENCIES,
          ].map((code) => ({ value: code, label: currencyName(code) }))}
          onChange={(code) => onChange({ currency: code })}
        />
      )}
      {format !== "plain" && (
        <NumberField
          label={t.decimals}
          value={value?.decimals}
          rule={rules.decimals}
          onChange={(decimals) => onChange({ decimals })}
        />
      )}
    </>
  );
}
