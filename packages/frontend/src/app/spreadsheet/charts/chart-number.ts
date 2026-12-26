import { formatValue, type ChartAxisOptions } from '@wafflebase/sheets';
import { intlLocale } from '@/lib/i18n/format';
import type { ChartValueFormat } from '../chart-utils';

/** A format of cells, or one chosen for a part of a chart. */
export type ChartNumberFormat = {
  nf: ChartValueFormat['nf'] | 'compact';
  dp?: number;
  cu?: string;
  /** Chosen, so a large amount is not made short. */
  exact?: true;
};

/**
 * The format of a part of a chart with number options of its own. `source` is
 * that of its cells, and `currency` what an amount is in if nothing says so.
 */
export function chosenFormat(
  source: ChartValueFormat | undefined,
  chosen: Pick<ChartAxisOptions, 'numberFormat' | 'decimals' | 'currency'>,
  currency = source?.cu,
): ChartNumberFormat | undefined {
  const { numberFormat, decimals } = chosen;
  if (numberFormat) {
    return {
      nf: numberFormat,
      dp: decimals,
      cu:
        numberFormat === 'currency' ? (chosen.currency ?? currency) : undefined,
      exact: true,
    };
  }
  return decimals === undefined
    ? source
    : { ...(source ?? { nf: 'number' }), dp: decimals, exact: true };
}

// Built on first use, not at import: the UI locale is read when formatting.
const cache = new Map<string, Intl.NumberFormat>();

function formatter(
  key: string,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  let known = cache.get(key);
  if (!known) {
    known = new Intl.NumberFormat(intlLocale(), options);
    cache.set(key, known);
  }
  return known;
}

const digits = (dp: number) => ({
  minimumFractionDigits: dp,
  maximumFractionDigits: dp,
});

const compact = (dp?: number) =>
  formatter(`compact:${dp}`, {
    notation: 'compact',
    ...(dp === undefined ? { maximumFractionDigits: 1 } : digits(dp)),
  });

/**
 * A value of a chart in the number format of its source column (`$1,200.00`,
 * `12.00%`), or as a plain number.
 */
export function formatChartValue(
  value: number,
  format: ChartNumberFormat | undefined,
): string {
  if (!format)
    return formatter('none', { maximumFractionDigits: 2 }).format(value);
  const { nf, dp, cu } = format;
  if (nf === 'compact') return compact(dp).format(value);
  // Cells have no decimals for it; a chart can ask for some.
  if (nf === 'plain' && dp !== undefined) {
    return formatter(`plain:${dp}`, {
      useGrouping: false,
      ...digits(dp),
    }).format(value);
  }
  return formatValue(String(value), nf, dp, { currency: cu });
}

/** The same for axes and data labels, where large amounts are short (`$12K`). */
export function formatChartTick(
  value: number,
  format: ChartNumberFormat | undefined,
): string {
  if (format?.exact || Math.abs(value) < 10_000)
    return formatChartValue(value, format);
  if (!format) return compact().format(value);
  // Gate on the format, not on `cu` alone: a stale `cu` can outlive a switch
  // to percent, and percent ticks must not render as `$10K`.
  const isCurrency = format.nf === 'currency' || format.nf === 'accounting';
  const currency =
    isCurrency && format.cu ? compactCurrency(format.cu) : undefined;
  return currency?.format(value) ?? formatChartValue(value, format);
}

function compactCurrency(currency: string): Intl.NumberFormat | undefined {
  try {
    return new Intl.NumberFormat(intlLocale(), {
      style: 'currency',
      currency,
      notation: 'compact',
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    });
  } catch {
    return undefined;
  }
}
