import { formatValue } from "@wafflebase/sheets";
import { intlLocale } from "@/lib/i18n/format";
import type { ChartValueFormat } from "../chart-utils";

// Built on first use, not at import: the UI locale is read when formatting.
let compactCache: Intl.NumberFormat | undefined;
let plainCache: Intl.NumberFormat | undefined;

function compact(): Intl.NumberFormat {
  return (compactCache ??= new Intl.NumberFormat(intlLocale(), {
    notation: "compact",
    maximumFractionDigits: 1,
  }));
}

function plain(): Intl.NumberFormat {
  return (plainCache ??= new Intl.NumberFormat(intlLocale(), {
    maximumFractionDigits: 2,
  }));
}

/**
 * A value of a chart in the number format of its source column (`$1,200.00`,
 * `12.00%`), or as a plain number.
 */
export function formatChartValue(
  value: number,
  format: ChartValueFormat | undefined,
): string {
  if (!format) return plain().format(value);
  return formatValue(String(value), format.nf, format.dp, {
    currency: format.cu,
  });
}

/** The same for axes and data labels, where large amounts are short (`$12K`). */
export function formatChartTick(
  value: number,
  format: ChartValueFormat | undefined,
): string {
  if (Math.abs(value) < 10_000) return formatChartValue(value, format);
  if (!format) return compact().format(value);
  // Gate on the format, not on `cu` alone: a stale `cu` can outlive a switch
  // to percent, and percent ticks must not render as `$10K`.
  const isCurrency = format.nf === "currency" || format.nf === "accounting";
  const currency =
    isCurrency && format.cu ? compactCurrency(format.cu) : undefined;
  return currency?.format(value) ?? formatChartValue(value, format);
}

function compactCurrency(currency: string): Intl.NumberFormat | undefined {
  try {
    return new Intl.NumberFormat(intlLocale(), {
      style: "currency",
      currency,
      notation: "compact",
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    });
  } catch {
    return undefined;
  }
}
