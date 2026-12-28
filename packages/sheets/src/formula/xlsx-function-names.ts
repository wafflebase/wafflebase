/**
 * How `.xlsx` files spell functions. Excel stores every function added after
 * Excel 2007 with a `_xlfn.` prefix, and shows `#NAME?` for one written
 * without it.
 */

const FutureFunctions = new Set(
  `ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST
  BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL
  BYROW CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV
  CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT
  CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH
  DAYS DECIMAL DROP ENCODEURL ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST
  F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FIELDVALUE FILTERXML FLOOR.MATH
  FLOOR.PRECISE FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY
  FORECAST.ETS.STAT FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV
  GAMMALN.PRECISE GAUSS HSTACK HYPGEOM.DIST IFNA IFS IMAGE IMCOSH IMCOT IMCSC
  IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ISOMITTED ISOWEEKNUM LAMBDA LET
  LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL
  MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE
  PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC
  PERMUTATIONA PHI POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG
  RANK.EQ REDUCE RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORTBY
  STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST
  TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW UNICHAR UNICODE
  UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEBSERVICE WEIBULL.DIST WRAPCOLS
  WRAPROWS XLOOKUP XMATCH XOR Z.TEST`.split(/\s+/),
);

/** These two carry a second prefix. */
const WorksheetFutureFunctions = new Set(['FILTER', 'SORT']);

export function toXlsxFunctionName(name: string): string {
  if (WorksheetFutureFunctions.has(name)) return `_xlfn._xlws.${name}`;
  return FutureFunctions.has(name) ? `_xlfn.${name}` : name;
}

/** A `LET` or `LAMBDA` name, as a file spells it. */
export function toXlsxParameterName(name: string): string {
  return `_xlpm.${name}`;
}

/**
 * Drops the storage prefixes a name starts with, leaving strings and sheet
 * names alone. `my_xlfn.var` is a valid parameter name.
 */
export function stripXlsxFunctionPrefixes(formula: string): string {
  if (!formula.includes('_xl')) return formula;
  return formula.replace(
    /"(?:[^"]|"")*"|'(?:[^']|'')*'|[\w.]+/g,
    (part) => part.replace(/^(?:_xl(?:fn|ws|pm)\.)+/, ''),
  );
}
