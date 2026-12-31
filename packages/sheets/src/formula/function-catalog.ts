import { defineMessages } from '@wafflebase/core/i18n';
import {
  koFunctionArgNames,
  koFunctionCategories,
  koFunctionDescriptions,
} from './function-catalog.ko';

/**
 * FunctionInfo describes a spreadsheet function for autocomplete display.
 * `description`, `category` and arg `name`s are the English source text;
 * UI code shows them through the `localizeFunction*` helpers below.
 */
export type FunctionArg = {
  name: string;
  optional?: boolean;
  repeating?: boolean;
};

export const SheetsFunctionCategoryOrder = [
  'Date',
  'Engineering',
  'Filter',
  'Financial',
  'Info',
  'Logical',
  'Lookup',
  'Math',
  'Operator',
  'Statistical',
  'Text',
  'Database',
  'Parser',
  'Array',
  'Web',
] as const;

export type FunctionCategory = (typeof SheetsFunctionCategoryOrder)[number];

export type FunctionInfo = {
  name: string;
  category: FunctionCategory;
  description: string;
  args: FunctionArg[];
};

const dateCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'TODAY',
    description: 'Returns the current date',
    args: [],
  },
  {
    name: 'NOW',
    description: 'Returns the current date and time',
    args: [],
  },
  {
    name: 'DATE',
    description: 'Returns a date from year, month, and day values',
    args: [
      { name: 'year' },
      { name: 'month' },
      { name: 'day' },
    ],
  },
  {
    name: 'TIME',
    description: 'Returns a time from hour, minute, and second values',
    args: [
      { name: 'hour' },
      { name: 'minute' },
      { name: 'second' },
    ],
  },
  {
    name: 'DAYS',
    description: 'Returns the number of days between two dates',
    args: [
      { name: 'end_date' },
      { name: 'start_date' },
    ],
  },
  {
    name: 'YEAR',
    description: 'Returns the year from a date',
    args: [
      { name: 'date' },
    ],
  },
  {
    name: 'MONTH',
    description: 'Returns the month from a date (1-12)',
    args: [
      { name: 'date' },
    ],
  },
  {
    name: 'DAY',
    description: 'Returns the day of the month from a date (1-31)',
    args: [
      { name: 'date' },
    ],
  },
  {
    name: 'HOUR',
    description: 'Returns the hour from a date/time (0-23)',
    args: [
      { name: 'time' },
    ],
  },
  {
    name: 'MINUTE',
    description: 'Returns the minute from a date/time (0-59)',
    args: [
      { name: 'time' },
    ],
  },
  {
    name: 'SECOND',
    description: 'Returns the second from a date/time (0-59)',
    args: [
      { name: 'time' },
    ],
  },
  {
    name: 'WEEKDAY',
    description: 'Returns day of the week as a number',
    args: [
      { name: 'date' },
      { name: 'type', optional: true },
    ],
  },
  {
    name: 'EDATE',
    description: 'Returns a date a specified number of months before or after another date',
    args: [
      { name: 'start_date' },
      { name: 'months' },
    ],
  },
  {
    name: 'EOMONTH',
    description: 'Returns the last day of the month a specified number of months away',
    args: [
      { name: 'start_date' },
      { name: 'months' },
    ],
  },
  {
    name: 'NETWORKDAYS',
    description: 'Returns the number of net working days between two dates',
    args: [
      { name: 'start_date' },
      { name: 'end_date' },
      { name: 'holidays', optional: true },
    ],
  },
  {
    name: 'DATEVALUE',
    description: 'Converts a date string to a date value',
    args: [
      { name: 'date_string' },
    ],
  },
  {
    name: 'TIMEVALUE',
    description: 'Returns the fraction of the day a time represents',
    args: [
      { name: 'time_string' },
    ],
  },
  {
    name: 'DATEDIF',
    description: 'Calculates the number of days, months, or years between two dates',
    args: [
      { name: 'start_date' },
      { name: 'end_date' },
      { name: 'unit' },
    ],
  },
  {
    name: 'WEEKNUM',
    description: 'Returns the week number of the year',
    args: [
      { name: 'date' },
      { name: 'type', optional: true },
    ],
  },
  {
    name: 'ISOWEEKNUM',
    description: 'Returns the ISO week number of the year',
    args: [
      { name: 'date' },
    ],
  },
  {
    name: 'WORKDAY',
    description: 'Returns a date that is a specified number of working days away',
    args: [
      { name: 'start_date' },
      { name: 'days' },
      { name: 'holidays', optional: true },
    ],
  },
  {
    name: 'YEARFRAC',
    description: 'Returns the fraction of the year between two dates',
    args: [
      { name: 'start_date' },
      { name: 'end_date' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'DAYS360',
    description: 'Returns the number of days between two dates using 360-day year',
    args: [
      { name: 'start_date' },
      { name: 'end_date' },
      { name: 'method', optional: true },
    ],
  },
  {
    name: 'WORKDAY.INTL',
    description: 'Returns a date that is a specified number of workdays with custom weekends',
    args: [
      { name: 'start_date' },
      { name: 'days' },
      { name: 'weekend', optional: true },
      { name: 'holidays', optional: true },
    ],
  },
  {
    name: 'NETWORKDAYS.INTL',
    description: 'Returns the number of working days between two dates with custom weekends',
    args: [
      { name: 'start_date' },
      { name: 'end_date' },
      { name: 'weekend', optional: true },
      { name: 'holidays', optional: true },
    ],
  },
];

const engineeringCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'DELTA',
    description: 'Tests whether two values are equal',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true },
    ],
  },
  {
    name: 'GESTEP',
    description: 'Tests whether a number is greater than or equal to a step value',
    args: [
      { name: 'number' },
      { name: 'step', optional: true },
    ],
  },
  {
    name: 'ERF',
    description: 'Returns the error function',
    args: [
      { name: 'lower_limit' },
      { name: 'upper_limit', optional: true },
    ],
  },
  {
    name: 'ERFC',
    description: 'Returns the complementary error function',
    args: [
      { name: 'x' },
    ],
  },
  {
    name: 'CONVERT',
    description: 'Converts a number from one measurement unit to another',
    args: [
      { name: 'number' },
      { name: 'from_unit' },
      { name: 'to_unit' },
    ],
  },
  {
    name: 'BITAND',
    description: 'Returns the bitwise AND of two numbers',
    args: [
      { name: 'number1' },
      { name: 'number2' },
    ],
  },
  {
    name: 'BITOR',
    description: 'Returns the bitwise OR of two numbers',
    args: [
      { name: 'number1' },
      { name: 'number2' },
    ],
  },
  {
    name: 'BITXOR',
    description: 'Returns the bitwise XOR of two numbers',
    args: [
      { name: 'number1' },
      { name: 'number2' },
    ],
  },
  {
    name: 'BITLSHIFT',
    description: 'Shifts a number left by a specified number of bits',
    args: [
      { name: 'number' },
      { name: 'shift_amount' },
    ],
  },
  {
    name: 'BITRSHIFT',
    description: 'Shifts a number right by a specified number of bits',
    args: [
      { name: 'number' },
      { name: 'shift_amount' },
    ],
  },
  {
    name: 'HEX2DEC',
    description: 'Converts a hexadecimal number to decimal',
    args: [
      { name: 'hex_string' },
    ],
  },
  {
    name: 'DEC2HEX',
    description: 'Converts a decimal number to hexadecimal',
    args: [
      { name: 'number' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'BIN2DEC',
    description: 'Converts a binary number to decimal',
    args: [
      { name: 'bin_string' },
    ],
  },
  {
    name: 'DEC2BIN',
    description: 'Converts a decimal number to binary',
    args: [
      { name: 'number' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'OCT2DEC',
    description: 'Converts an octal number to decimal',
    args: [
      { name: 'oct_string' },
    ],
  },
  {
    name: 'DEC2OCT',
    description: 'Converts a decimal number to octal',
    args: [
      { name: 'number' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'COMPLEX',
    description: 'Creates a complex number from real and imaginary parts',
    args: [
      { name: 'real' },
      { name: 'imaginary' },
      { name: 'suffix', optional: true },
    ],
  },
  {
    name: 'IMREAL',
    description: 'Returns the real part of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMAGINARY',
    description: 'Returns the imaginary part of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMABS',
    description: 'Returns the absolute value (modulus) of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMSUM',
    description: 'Returns the sum of complex numbers',
    args: [
      { name: 'complex1' },
      { name: 'complex2', optional: true, repeating: true },
    ],
  },
  {
    name: 'IMSUB',
    description: 'Returns the difference of two complex numbers',
    args: [
      { name: 'complex1' },
      { name: 'complex2' },
    ],
  },
  {
    name: 'IMPRODUCT',
    description: 'Returns the product of complex numbers',
    args: [
      { name: 'complex1' },
      { name: 'complex2', optional: true, repeating: true },
    ],
  },
  {
    name: 'IMDIV',
    description: 'Returns the quotient of two complex numbers',
    args: [
      { name: 'complex1' },
      { name: 'complex2' },
    ],
  },
  {
    name: 'IMCONJUGATE',
    description: 'Returns the complex conjugate of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMARGUMENT',
    description: 'Returns the argument (angle) of a complex number in radians',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMPOWER',
    description: 'Returns a complex number raised to a power',
    args: [
      { name: 'complex_number' },
      { name: 'power' },
    ],
  },
  {
    name: 'IMSQRT',
    description: 'Returns the square root of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMEXP',
    description: 'Returns e raised to a complex power',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMLN',
    description: 'Returns the natural logarithm of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMLOG2',
    description: 'Returns the base-2 logarithm of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMLOG10',
    description: 'Returns the base-10 logarithm of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMSIN',
    description: 'Returns the sine of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMCOS',
    description: 'Returns the cosine of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMTAN',
    description: 'Returns the tangent of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMSINH',
    description: 'Returns the hyperbolic sine of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMCOSH',
    description: 'Returns the hyperbolic cosine of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMSEC',
    description: 'Returns the secant of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMCSC',
    description: 'Returns the cosecant of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'IMCOT',
    description: 'Returns the cotangent of a complex number',
    args: [
      { name: 'complex_number' },
    ],
  },
  {
    name: 'HEX2BIN',
    description: 'Converts a hexadecimal number to binary',
    args: [
      { name: 'hex_string' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'HEX2OCT',
    description: 'Converts a hexadecimal number to octal',
    args: [
      { name: 'hex_string' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'BIN2HEX',
    description: 'Converts a binary number to hexadecimal',
    args: [
      { name: 'bin_string' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'BIN2OCT',
    description: 'Converts a binary number to octal',
    args: [
      { name: 'bin_string' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'OCT2HEX',
    description: 'Converts an octal number to hexadecimal',
    args: [
      { name: 'oct_string' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'OCT2BIN',
    description: 'Converts an octal number to binary',
    args: [
      { name: 'oct_string' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'BESSELJ',
    description: 'Returns the Bessel function of the first kind Jn(x)',
    args: [
      { name: 'x' },
      { name: 'n' },
    ],
  },
  {
    name: 'BESSELY',
    description: 'Returns the Bessel function of the second kind Yn(x)',
    args: [
      { name: 'x' },
      { name: 'n' },
    ],
  },
  {
    name: 'BESSELI',
    description: 'Returns the modified Bessel function of the first kind In(x)',
    args: [
      { name: 'x' },
      { name: 'n' },
    ],
  },
  {
    name: 'BESSELK',
    description: 'Returns the modified Bessel function of the second kind Kn(x)',
    args: [
      { name: 'x' },
      { name: 'n' },
    ],
  },
];

const financialCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'PMT',
    description: 'Returns the periodic payment for an annuity',
    args: [
      { name: 'rate' },
      { name: 'nper' },
      { name: 'pv' },
      { name: 'fv', optional: true },
      { name: 'type', optional: true },
    ],
  },
  {
    name: 'FV',
    description: 'Returns the future value of an investment',
    args: [
      { name: 'rate' },
      { name: 'nper' },
      { name: 'pmt' },
      { name: 'pv', optional: true },
      { name: 'type', optional: true },
    ],
  },
  {
    name: 'PV',
    description: 'Returns the present value of an investment',
    args: [
      { name: 'rate' },
      { name: 'nper' },
      { name: 'pmt' },
      { name: 'fv', optional: true },
      { name: 'type', optional: true },
    ],
  },
  {
    name: 'NPV',
    description: 'Returns the net present value of an investment',
    args: [
      { name: 'rate' },
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'NPER',
    description: 'Returns the number of periods for an investment',
    args: [
      { name: 'rate' },
      { name: 'pmt' },
      { name: 'pv' },
      { name: 'fv', optional: true },
      { name: 'type', optional: true },
    ],
  },
  {
    name: 'IPMT',
    description: 'Returns the interest portion of a payment',
    args: [
      { name: 'rate' },
      { name: 'period' },
      { name: 'nper' },
      { name: 'pv' },
      { name: 'fv', optional: true },
      { name: 'type', optional: true },
    ],
  },
  {
    name: 'PPMT',
    description: 'Returns the principal portion of a payment',
    args: [
      { name: 'rate' },
      { name: 'period' },
      { name: 'nper' },
      { name: 'pv' },
      { name: 'fv', optional: true },
      { name: 'type', optional: true },
    ],
  },
  {
    name: 'SLN',
    description: 'Returns the straight-line depreciation of an asset',
    args: [
      { name: 'cost' },
      { name: 'salvage' },
      { name: 'life' },
    ],
  },
  {
    name: 'EFFECT',
    description: 'Returns the effective annual interest rate',
    args: [
      { name: 'nominal_rate' },
      { name: 'periods_per_year' },
    ],
  },
  {
    name: 'RATE',
    description: 'Returns the interest rate per period of an annuity',
    args: [
      { name: 'nper' },
      { name: 'pmt' },
      { name: 'pv' },
      { name: 'fv', optional: true },
      { name: 'type', optional: true },
      { name: 'guess', optional: true },
    ],
  },
  {
    name: 'IRR',
    description: 'Returns the internal rate of return for a series of cash flows',
    args: [
      { name: 'values' },
      { name: 'guess', optional: true },
    ],
  },
  {
    name: 'DB',
    description: 'Returns the depreciation using the fixed-declining balance method',
    args: [
      { name: 'cost' },
      { name: 'salvage' },
      { name: 'life' },
      { name: 'period' },
      { name: 'month', optional: true },
    ],
  },
  {
    name: 'DDB',
    description: 'Returns the depreciation using the double-declining balance method',
    args: [
      { name: 'cost' },
      { name: 'salvage' },
      { name: 'life' },
      { name: 'period' },
      { name: 'factor', optional: true },
    ],
  },
  {
    name: 'NOMINAL',
    description: 'Returns the nominal annual interest rate',
    args: [
      { name: 'effective_rate' },
      { name: 'periods_per_year' },
    ],
  },
  {
    name: 'CUMIPMT',
    description: 'Returns the cumulative interest paid between two periods',
    args: [
      { name: 'rate' },
      { name: 'nper' },
      { name: 'pv' },
      { name: 'start_period' },
      { name: 'end_period' },
      { name: 'type' },
    ],
  },
  {
    name: 'CUMPRINC',
    description: 'Returns the cumulative principal paid between two periods',
    args: [
      { name: 'rate' },
      { name: 'nper' },
      { name: 'pv' },
      { name: 'start_period' },
      { name: 'end_period' },
      { name: 'type' },
    ],
  },
  {
    name: 'XNPV',
    description: 'Returns net present value for irregular cash flows',
    args: [
      { name: 'rate' },
      { name: 'values' },
      { name: 'dates' },
    ],
  },
  {
    name: 'XIRR',
    description: 'Returns internal rate of return for irregular cash flows',
    args: [
      { name: 'values' },
      { name: 'dates' },
      { name: 'guess', optional: true },
    ],
  },
  {
    name: 'SYD',
    description: 'Returns the sum-of-years-digits depreciation',
    args: [
      { name: 'cost' },
      { name: 'salvage' },
      { name: 'life' },
      { name: 'period' },
    ],
  },
  {
    name: 'MIRR',
    description: 'Returns the modified internal rate of return',
    args: [
      { name: 'values' },
      { name: 'finance_rate' },
      { name: 'reinvest_rate' },
    ],
  },
  {
    name: 'TBILLEQ',
    description: 'Returns the bond-equivalent yield for a T-bill',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'discount' },
    ],
  },
  {
    name: 'TBILLPRICE',
    description: 'Returns the price per $100 for a T-bill',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'discount' },
    ],
  },
  {
    name: 'TBILLYIELD',
    description: 'Returns the yield for a T-bill',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'price' },
    ],
  },
  {
    name: 'DOLLARDE',
    description: 'Converts a fractional dollar price to a decimal price',
    args: [
      { name: 'fractional_dollar' },
      { name: 'fraction' },
    ],
  },
  {
    name: 'DOLLARFR',
    description: 'Converts a decimal dollar price to a fractional price',
    args: [
      { name: 'decimal_dollar' },
      { name: 'fraction' },
    ],
  },
  {
    name: 'ACCRINT',
    description: 'Returns the accrued interest for a security that pays periodic interest',
    args: [
      { name: 'issue' },
      { name: 'first_interest' },
      { name: 'settlement' },
      { name: 'rate' },
      { name: 'par' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'ACCRINTM',
    description: 'Returns the accrued interest for a security that pays at maturity',
    args: [
      { name: 'issue' },
      { name: 'settlement' },
      { name: 'rate' },
      { name: 'par' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'COUPDAYBS',
    description: 'Returns the number of days from the coupon period start to settlement',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'COUPDAYS',
    description: 'Returns the number of days in the coupon period containing settlement',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'COUPDAYSNC',
    description: 'Returns the number of days from settlement to the next coupon date',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'COUPNCD',
    description: 'Returns the next coupon date after settlement',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'COUPNUM',
    description: 'Returns the number of coupons between settlement and maturity',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'COUPPCD',
    description: 'Returns the previous coupon date before settlement',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'DISC',
    description: 'Returns the discount rate for a security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'price' },
      { name: 'redemption' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'PRICEDISC',
    description: 'Returns the price of a discounted security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'discount' },
      { name: 'redemption' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'YIELDDISC',
    description: 'Returns the annual yield for a discounted security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'price' },
      { name: 'redemption' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'DURATION',
    description: 'Returns the Macaulay duration of a security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'coupon' },
      { name: 'yield' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'MDURATION',
    description: 'Returns the modified Macaulay duration of a security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'coupon' },
      { name: 'yield' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'RECEIVED',
    description: 'Returns the amount received at maturity for a fully invested security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'investment' },
      { name: 'discount' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'INTRATE',
    description: 'Returns the interest rate for a fully invested security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'investment' },
      { name: 'redemption' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'PRICE',
    description: 'Returns the price per $100 face value of a coupon-paying security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'rate' },
      { name: 'yield' },
      { name: 'redemption' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'YIELD',
    description: 'Returns the yield on a coupon-paying security',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'rate' },
      { name: 'price' },
      { name: 'redemption' },
      { name: 'frequency' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'PRICEMAT',
    description: 'Returns the price of a security that pays at maturity',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'issue' },
      { name: 'rate' },
      { name: 'yield' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'YIELDMAT',
    description: 'Returns the yield of a security that pays at maturity',
    args: [
      { name: 'settlement' },
      { name: 'maturity' },
      { name: 'issue' },
      { name: 'rate' },
      { name: 'price' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'AMORLINC',
    description: 'Returns the depreciation for each accounting period (French linear)',
    args: [
      { name: 'cost' },
      { name: 'purchase_date' },
      { name: 'first_period' },
      { name: 'salvage' },
      { name: 'period' },
      { name: 'rate' },
      { name: 'basis', optional: true },
    ],
  },
  {
    name: 'ISPMT',
    description: 'Returns the interest paid during a specific period of a loan',
    args: [
      { name: 'rate' },
      { name: 'period' },
      { name: 'nper' },
      { name: 'pv' },
    ],
  },
  {
    name: 'FVSCHEDULE',
    description: 'Returns the future value of a principal after applying a schedule of rates',
    args: [
      { name: 'principal' },
      { name: 'schedule' },
    ],
  },
  {
    name: 'PDURATION',
    description: 'Returns the number of periods for an investment to reach a specified value',
    args: [
      { name: 'rate' },
      { name: 'pv' },
      { name: 'fv' },
    ],
  },
  {
    name: 'RRI',
    description: 'Returns the equivalent interest rate for the growth of an investment',
    args: [
      { name: 'nper' },
      { name: 'pv' },
      { name: 'fv' },
    ],
  },
];

const infoCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'ISBLANK',
    description: 'Checks whether a value is blank',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISNUMBER',
    description: 'Checks whether a value is a number',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISTEXT',
    description: 'Checks whether a value is text',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISERROR',
    description: 'Checks whether a value is any error',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISERR',
    description: 'Checks whether a value is an error except #N/A',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISNA',
    description: 'Checks whether a value is the #N/A error',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISLOGICAL',
    description: 'Checks whether a value is boolean',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISNONTEXT',
    description: 'Checks whether a value is not text',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'N',
    description: 'Converts a value to a number',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'TYPE',
    description: 'Returns a number indicating the data type of a value',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'NA',
    description: 'Returns the #N/A error value',
    args: [],
  },
  {
    name: 'ERROR.TYPE',
    description: 'Returns a number corresponding to the error type',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISDATE',
    description: 'Checks whether a value is a date',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISURL',
    description: 'Returns TRUE if a value is a valid URL',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ISFORMULA',
    description: 'Returns TRUE if a cell contains a formula',
    args: [
      { name: 'cell' },
    ],
  },
  {
    name: 'FORMULATEXT',
    description: 'Returns the formula of a cell as a string',
    args: [
      { name: 'cell' },
    ],
  },
  {
    name: 'ISREF',
    description: 'Returns TRUE if the value is a reference',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'SHEET',
    description: 'Returns the sheet number of a reference',
    args: [
      { name: 'value', optional: true },
    ],
  },
  {
    name: 'SHEETS',
    description: 'Returns the number of sheets in a reference',
    args: [
      { name: 'reference', optional: true },
    ],
  },
  {
    name: 'AREAS',
    description: 'Returns the number of areas in a reference',
    args: [
      { name: 'reference' },
    ],
  },
  {
    name: 'CELL',
    description: 'Returns information about a cell',
    args: [
      { name: 'info_type' },
      { name: 'reference', optional: true },
    ],
  },
];

const logicalCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'IF',
    description: 'Returns one value if true and another if false',
    args: [
      { name: 'condition' },
      { name: 'value_if_true' },
      { name: 'value_if_false', optional: true },
    ],
  },
  {
    name: 'IFS',
    description: 'Returns the first value whose condition is true',
    args: [
      { name: 'condition1' },
      { name: 'value1' },
      { name: 'condition2', optional: true, repeating: true },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'SWITCH',
    description: 'Matches an expression against case/value pairs',
    args: [
      { name: 'expression' },
      { name: 'case1' },
      { name: 'value1' },
      { name: 'case2_or_default', optional: true, repeating: true },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'AND',
    description: 'Returns TRUE if all arguments are true',
    args: [
      { name: 'logical1' },
      { name: 'logical2', optional: true, repeating: true },
    ],
  },
  {
    name: 'OR',
    description: 'Returns TRUE if any argument is true',
    args: [
      { name: 'logical1' },
      { name: 'logical2', optional: true, repeating: true },
    ],
  },
  {
    name: 'NOT',
    description: 'Returns the opposite of a logical value',
    args: [
      { name: 'logical' },
    ],
  },
  {
    name: 'TRUE',
    description: 'Returns the boolean value TRUE',
    args: [],
  },
  {
    name: 'FALSE',
    description: 'Returns the boolean value FALSE',
    args: [],
  },
  {
    name: 'IFERROR',
    description: 'Returns a value if no error, otherwise returns an alternate value',
    args: [
      { name: 'value' },
      { name: 'value_if_error' },
    ],
  },
  {
    name: 'IFNA',
    description: 'Returns a value if no #N/A error, otherwise returns an alternate value',
    args: [
      { name: 'value' },
      { name: 'value_if_na' },
    ],
  },
  {
    name: 'XOR',
    description: 'Returns TRUE if an odd number of arguments are TRUE',
    args: [
      { name: 'logical1' },
      { name: 'logical2', optional: true, repeating: true },
    ],
  },
  {
    name: 'CHOOSE',
    description: 'Returns a value from a list based on index',
    args: [
      { name: 'index' },
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
];

const lookupCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'MATCH',
    description: 'Returns the position of an item in a one-dimensional range',
    args: [
      { name: 'search_key' },
      { name: 'range' },
      { name: 'search_type', optional: true },
    ],
  },
  {
    name: 'INDEX',
    description: 'Returns the value at a given row and column of a range',
    args: [
      { name: 'reference' },
      { name: 'row', optional: true },
      { name: 'column', optional: true },
    ],
  },
  {
    name: 'VLOOKUP',
    description: 'Looks up a value in the first column of a range',
    args: [
      { name: 'search_key' },
      { name: 'range' },
      { name: 'index' },
      { name: 'is_sorted', optional: true },
    ],
  },
  {
    name: 'HLOOKUP',
    description: 'Looks up a value in the first row of a range',
    args: [
      { name: 'search_key' },
      { name: 'range' },
      { name: 'index' },
      { name: 'is_sorted', optional: true },
    ],
  },
  {
    name: 'ROW',
    description: 'Returns the row number of a reference',
    args: [
      { name: 'reference', optional: true },
    ],
  },
  {
    name: 'COLUMN',
    description: 'Returns the column number of a reference',
    args: [
      { name: 'reference', optional: true },
    ],
  },
  {
    name: 'ROWS',
    description: 'Returns the number of rows in a range',
    args: [
      { name: 'range' },
    ],
  },
  {
    name: 'COLUMNS',
    description: 'Returns the number of columns in a range',
    args: [
      { name: 'range' },
    ],
  },
  {
    name: 'ADDRESS',
    description: 'Returns a cell reference as text given row and column numbers',
    args: [
      { name: 'row' },
      { name: 'column' },
      { name: 'abs_num', optional: true },
      { name: 'a1', optional: true },
    ],
  },
  {
    name: 'HYPERLINK',
    description: 'Creates a hyperlink in a cell',
    args: [
      { name: 'url' },
      { name: 'link_label', optional: true },
    ],
  },
  {
    name: 'LOOKUP',
    description: 'Searches a sorted range for a key',
    args: [
      { name: 'search_key' },
      { name: 'search_range' },
      { name: 'result_range', optional: true },
    ],
  },
  {
    name: 'INDIRECT',
    description: 'Returns the reference specified by a text string',
    args: [
      { name: 'cell_reference' },
      { name: 'is_A1_notation', optional: true },
    ],
  },
  {
    name: 'XLOOKUP',
    description: 'Searches a range for a match and returns a corresponding item',
    args: [
      { name: 'search_key' },
      { name: 'lookup_range' },
      { name: 'return_range' },
      { name: 'if_not_found', optional: true },
      { name: 'match_mode', optional: true },
      { name: 'search_mode', optional: true },
    ],
  },
  {
    name: 'OFFSET',
    description: 'Returns a reference offset from a starting reference',
    args: [
      { name: 'reference' },
      { name: 'rows' },
      { name: 'cols' },
      { name: 'height', optional: true },
      { name: 'width', optional: true },
    ],
  },
  {
    name: 'SORT',
    description: 'Sorts a range of data',
    args: [
      { name: 'range' },
      { name: 'sort_index', optional: true },
      { name: 'sort_order', optional: true },
    ],
  },
  {
    name: 'FLATTEN',
    description: 'Flattens a range into a single column',
    args: [
      { name: 'range' },
    ],
  },
  {
    name: 'TRANSPOSE',
    description: 'Transposes the rows and columns of a range',
    args: [
      { name: 'range' },
    ],
  },
  {
    name: 'XMATCH',
    description: 'Returns the relative position of a value in an array',
    args: [
      { name: 'lookup_value' },
      { name: 'lookup_array' },
      { name: 'match_mode', optional: true },
      { name: 'search_mode', optional: true },
    ],
  },
  {
    name: 'TOCOL',
    description: 'Transforms an array into a single column',
    args: [
      { name: 'array' },
      { name: 'ignore', optional: true },
      { name: 'scan_by_column', optional: true },
    ],
  },
  {
    name: 'TOROW',
    description: 'Transforms an array into a single row',
    args: [
      { name: 'array' },
      { name: 'ignore', optional: true },
      { name: 'scan_by_column', optional: true },
    ],
  },
  {
    name: 'CHOOSEROWS',
    description: 'Returns specified rows from an array',
    args: [
      { name: 'array' },
      { name: 'row_num1' },
      { name: 'row_num2', optional: true },
    ],
  },
  {
    name: 'CHOOSECOLS',
    description: 'Returns specified columns from an array',
    args: [
      { name: 'array' },
      { name: 'col_num1' },
      { name: 'col_num2', optional: true, repeating: true },
    ],
  },
  {
    name: 'TAKE',
    description: 'Returns rows or columns from the start or end of an array',
    args: [
      { name: 'array' },
      { name: 'rows' },
      { name: 'columns', optional: true },
    ],
  },
  {
    name: 'DROP',
    description: 'Removes rows or columns from the start or end of an array',
    args: [
      { name: 'array' },
      { name: 'rows' },
      { name: 'columns', optional: true },
    ],
  },
  {
    name: 'HSTACK',
    description: 'Appends arrays horizontally',
    args: [
      { name: 'range1' },
      { name: 'range2', optional: true, repeating: true },
    ],
  },
  {
    name: 'VSTACK',
    description: 'Appends arrays vertically',
    args: [
      { name: 'range1' },
      { name: 'range2', optional: true },
    ],
  },
  {
    name: 'SORTBY',
    description: 'Sorts a range by another range',
    args: [
      { name: 'array' },
      { name: 'by_array' },
      { name: 'sort_order', optional: true },
    ],
  },
  {
    name: 'WRAPCOLS',
    description: 'Wraps a row or column of values into columns',
    args: [
      { name: 'vector' },
      { name: 'wrap_count' },
      { name: 'pad_with', optional: true },
    ],
  },
  {
    name: 'WRAPROWS',
    description: 'Wraps a row or column of values into rows',
    args: [
      { name: 'vector' },
      { name: 'wrap_count' },
      { name: 'pad_with', optional: true },
    ],
  },
  {
    name: 'FILTER',
    description: 'Filters an array based on a boolean array',
    args: [
      { name: 'array' },
      { name: 'include' },
      { name: 'if_empty', optional: true },
    ],
  },
  {
    name: 'EXPAND',
    description: 'Expands an array to specified dimensions',
    args: [
      { name: 'array' },
      { name: 'rows' },
      { name: 'columns', optional: true },
      { name: 'pad_with', optional: true },
    ],
  },
];

const mathCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'SUM',
    description: 'Returns the sum of a series of numbers',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'ABS',
    description: 'Returns the absolute value of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ROUND',
    description: 'Rounds a number to a certain number of decimal places',
    args: [
      { name: 'value' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'ROUNDUP',
    description: 'Rounds a number away from zero',
    args: [
      { name: 'value' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'ROUNDDOWN',
    description: 'Rounds a number toward zero',
    args: [
      { name: 'value' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'INT',
    description: 'Rounds a number down to the nearest integer',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'MOD',
    description: 'Returns the remainder after division',
    args: [
      { name: 'dividend' },
      { name: 'divisor' },
    ],
  },
  {
    name: 'SQRT',
    description: 'Returns the positive square root of a number',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'POWER',
    description: 'Returns a number raised to a power',
    args: [
      { name: 'base' },
      { name: 'exponent' },
    ],
  },
  {
    name: 'PRODUCT',
    description: 'Multiplies a series of numbers',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'RAND',
    description: 'Returns a random number between 0 and 1',
    args: [],
  },
  {
    name: 'RANDBETWEEN',
    description: 'Returns a random integer between two values',
    args: [
      { name: 'low' },
      { name: 'high' },
    ],
  },
  {
    name: 'COUNTBLANK',
    description: 'Counts empty cells',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'COUNTIF',
    description: 'Counts values in a range that meet a criterion',
    args: [
      { name: 'range' },
      { name: 'criterion' },
    ],
  },
  {
    name: 'SUMIF',
    description: 'Sums values in a range that meet a criterion',
    args: [
      { name: 'range' },
      { name: 'criterion' },
      { name: 'sum_range', optional: true },
    ],
  },
  {
    name: 'COUNTIFS',
    description: 'Counts values that meet multiple criteria',
    args: [
      { name: 'criteria_range1' },
      { name: 'criterion1' },
      { name: 'criteria_range2', optional: true, repeating: true },
      { name: 'criterion2', optional: true, repeating: true },
    ],
  },
  {
    name: 'SUMIFS',
    description: 'Sums values that meet multiple criteria',
    args: [
      { name: 'sum_range' },
      { name: 'criteria_range1' },
      { name: 'criterion1' },
      { name: 'criteria_range2', optional: true, repeating: true },
      { name: 'criterion2', optional: true, repeating: true },
    ],
  },
  {
    name: 'PI',
    description: 'Returns the value of Pi',
    args: [],
  },
  {
    name: 'SIGN',
    description: 'Returns the sign of a number (-1, 0, or 1)',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'EVEN',
    description: 'Rounds a number up to the nearest even integer',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ODD',
    description: 'Rounds a number up to the nearest odd integer',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'EXP',
    description: 'Returns Euler\'s number raised to a power',
    args: [
      { name: 'exponent' },
    ],
  },
  {
    name: 'LN',
    description: 'Returns the natural logarithm of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'LOG',
    description: 'Returns the logarithm of a number given a base',
    args: [
      { name: 'number' },
      { name: 'base', optional: true },
    ],
  },
  {
    name: 'LOG10',
    description: 'Returns the base-10 logarithm of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'SIN',
    description: 'Returns the sine of an angle in radians',
    args: [
      { name: 'angle' },
    ],
  },
  {
    name: 'COS',
    description: 'Returns the cosine of an angle in radians',
    args: [
      { name: 'angle' },
    ],
  },
  {
    name: 'TAN',
    description: 'Returns the tangent of an angle in radians',
    args: [
      { name: 'angle' },
    ],
  },
  {
    name: 'ASIN',
    description: 'Returns the inverse sine of a value in radians',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ACOS',
    description: 'Returns the inverse cosine of a value in radians',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ATAN',
    description: 'Returns the inverse tangent of a value in radians',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'ATAN2',
    description: 'Returns the angle between the x-axis and a point',
    args: [
      { name: 'x' },
      { name: 'y' },
    ],
  },
  {
    name: 'DEGREES',
    description: 'Converts an angle from radians to degrees',
    args: [
      { name: 'angle' },
    ],
  },
  {
    name: 'RADIANS',
    description: 'Converts an angle from degrees to radians',
    args: [
      { name: 'angle' },
    ],
  },
  {
    name: 'CEILING',
    description: 'Rounds a number up to the nearest multiple of significance',
    args: [
      { name: 'number' },
      { name: 'significance', optional: true },
    ],
  },
  {
    name: 'FLOOR',
    description: 'Rounds a number down to the nearest multiple of significance',
    args: [
      { name: 'number' },
      { name: 'significance', optional: true },
    ],
  },
  {
    name: 'TRUNC',
    description: 'Truncates a number to a given number of decimal places',
    args: [
      { name: 'number' },
      { name: 'places', optional: true },
    ],
  },
  {
    name: 'MROUND',
    description: 'Rounds a number to the nearest specified multiple',
    args: [
      { name: 'number' },
      { name: 'multiple' },
    ],
  },
  {
    name: 'SUMPRODUCT',
    description: 'Multiplies corresponding components and returns the sum',
    args: [
      { name: 'array1' },
      { name: 'array2', optional: true, repeating: true },
    ],
  },
  {
    name: 'GCD',
    description: 'Returns the greatest common divisor',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'LCM',
    description: 'Returns the least common multiple',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'COMBIN',
    description: 'Returns the number of combinations for a given number of items',
    args: [
      { name: 'n' },
      { name: 'k' },
    ],
  },
  {
    name: 'FACT',
    description: 'Returns the factorial of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'QUOTIENT',
    description: 'Returns the integer portion of a division',
    args: [
      { name: 'numerator' },
      { name: 'denominator' },
    ],
  },
  {
    name: 'SUMSQ',
    description: 'Returns the sum of the squares of the arguments',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'ISEVEN',
    description: 'Checks whether a number is even',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ISODD',
    description: 'Checks whether a number is odd',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'FACTDOUBLE',
    description: 'Returns the double factorial of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'BASE',
    description: 'Converts a number to text in another base',
    args: [
      { name: 'number' },
      { name: 'base' },
      { name: 'min_length', optional: true },
    ],
  },
  {
    name: 'DECIMAL',
    description: 'Converts text from another base to a decimal number',
    args: [
      { name: 'text' },
      { name: 'base' },
    ],
  },
  {
    name: 'SQRTPI',
    description: 'Returns the square root of number * PI',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'SINH',
    description: 'Returns the hyperbolic sine of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'COSH',
    description: 'Returns the hyperbolic cosine of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'TANH',
    description: 'Returns the hyperbolic tangent of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ASINH',
    description: 'Returns the inverse hyperbolic sine of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ACOSH',
    description: 'Returns the inverse hyperbolic cosine of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ATANH',
    description: 'Returns the inverse hyperbolic tangent of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'COT',
    description: 'Returns the cotangent of an angle in radians',
    args: [
      { name: 'angle' },
    ],
  },
  {
    name: 'CSC',
    description: 'Returns the cosecant of an angle in radians',
    args: [
      { name: 'angle' },
    ],
  },
  {
    name: 'SEC',
    description: 'Returns the secant of an angle in radians',
    args: [
      { name: 'angle' },
    ],
  },
  {
    name: 'ARABIC',
    description: 'Converts a Roman numeral to a number',
    args: [
      { name: 'roman_numeral' },
    ],
  },
  {
    name: 'ROMAN',
    description: 'Converts a number to Roman numeral text',
    args: [
      { name: 'number' },
      { name: 'form', optional: true },
    ],
  },
  {
    name: 'MULTINOMIAL',
    description: 'Returns the multinomial coefficient',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'SERIESSUM',
    description: 'Returns the sum of a power series',
    args: [
      { name: 'x' },
      { name: 'n' },
      { name: 'm' },
      { name: 'coefficients' },
    ],
  },
  {
    name: 'CEILING.MATH',
    description: 'Rounds a number up to the nearest integer or multiple of significance',
    args: [
      { name: 'number' },
      { name: 'significance', optional: true },
      { name: 'mode', optional: true },
    ],
  },
  {
    name: 'FLOOR.MATH',
    description: 'Rounds a number down to the nearest integer or multiple of significance',
    args: [
      { name: 'number' },
      { name: 'significance', optional: true },
      { name: 'mode', optional: true },
    ],
  },
  {
    name: 'CEILING.PRECISE',
    description: 'Rounds a number up to the nearest multiple of significance, ignoring sign',
    args: [
      { name: 'number' },
      { name: 'significance', optional: true },
    ],
  },
  {
    name: 'FLOOR.PRECISE',
    description: 'Rounds a number down to the nearest multiple of significance, ignoring sign',
    args: [
      { name: 'number' },
      { name: 'significance', optional: true },
    ],
  },
  {
    name: 'SUMX2MY2',
    description: 'Returns the sum of differences of squares of corresponding values',
    args: [
      { name: 'array_x' },
      { name: 'array_y' },
    ],
  },
  {
    name: 'SUMX2PY2',
    description: 'Returns the sum of sums of squares of corresponding values',
    args: [
      { name: 'array_x' },
      { name: 'array_y' },
    ],
  },
  {
    name: 'SUMXMY2',
    description: 'Returns the sum of squares of differences of corresponding values',
    args: [
      { name: 'array_x' },
      { name: 'array_y' },
    ],
  },
  {
    name: 'SEQUENCE',
    description: 'Generates a sequence of numbers',
    args: [
      { name: 'rows' },
      { name: 'columns', optional: true },
      { name: 'start', optional: true },
      { name: 'step', optional: true },
    ],
  },
  {
    name: 'RANDARRAY',
    description: 'Generates an array of random numbers',
    args: [
      { name: 'rows', optional: true },
      { name: 'columns', optional: true },
      { name: 'min', optional: true },
      { name: 'max', optional: true },
      { name: 'whole_number', optional: true },
    ],
  },
  {
    name: 'SUBTOTAL',
    description: 'Returns a subtotal using a specified aggregate function',
    args: [
      { name: 'function_num' },
      { name: 'ref1' },
      { name: 'ref2', optional: true, repeating: true },
    ],
  },
  {
    name: 'MDETERM',
    description: 'Returns the determinant of a square matrix',
    args: [
      { name: 'square_matrix' },
    ],
  },
  {
    name: 'COMBINA',
    description: 'Returns the number of combinations with repetition',
    args: [
      { name: 'n' },
      { name: 'k' },
    ],
  },
  {
    name: 'MMULT',
    description: 'Returns the matrix product of two arrays',
    args: [
      { name: 'array1' },
      { name: 'array2' },
    ],
  },
  {
    name: 'MINVERSE',
    description: 'Returns the inverse matrix of a square array',
    args: [
      { name: 'array' },
    ],
  },
  {
    name: 'ISO.CEILING',
    description: 'Rounds a number up to the nearest integer or multiple of significance',
    args: [
      { name: 'number' },
      { name: 'significance', optional: true },
    ],
  },
  {
    name: 'SECH',
    description: 'Returns the hyperbolic secant of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'CSCH',
    description: 'Returns the hyperbolic cosecant of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'COTH',
    description: 'Returns the hyperbolic cotangent of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ACOT',
    description: 'Returns the arccotangent of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ACOTH',
    description: 'Returns the inverse hyperbolic cotangent of a number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'MUNIT',
    description: 'Returns the identity matrix of the specified dimension',
    args: [
      { name: 'dimension' },
    ],
  },
];

const operatorCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'CONCAT',
    description: 'Joins text values into one string',
    args: [
      { name: 'text1' },
      { name: 'text2' },
      { name: 'text3', optional: true, repeating: true },
    ],
  },
  {
    name: 'UNIQUE',
    description: 'Returns unique values from a range',
    args: [
      { name: 'range' },
    ],
  },
  {
    name: 'ADD',
    description: 'Returns the sum of two numbers',
    args: [
      { name: 'value1' },
      { name: 'value2' },
    ],
  },
  {
    name: 'MINUS',
    description: 'Returns the difference of two numbers',
    args: [
      { name: 'value1' },
      { name: 'value2' },
    ],
  },
  {
    name: 'MULTIPLY',
    description: 'Returns the product of two numbers',
    args: [
      { name: 'factor1' },
      { name: 'factor2' },
    ],
  },
  {
    name: 'DIVIDE',
    description: 'Returns the result of dividing one number by another',
    args: [
      { name: 'dividend' },
      { name: 'divisor' },
    ],
  },
  {
    name: 'POW',
    description: 'Returns the result of raising a number to a power',
    args: [
      { name: 'base' },
      { name: 'exponent' },
    ],
  },
  {
    name: 'UMINUS',
    description: 'Returns the negation of a number',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'UPLUS',
    description: 'Returns the unary positive of a number',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'UNARY_PERCENT',
    description: 'Returns a value interpreted as a percentage',
    args: [
      { name: 'percentage' },
    ],
  },
  {
    name: 'EQ',
    description: 'Returns TRUE if two values are equal',
    args: [
      { name: 'value1' },
      { name: 'value2' },
    ],
  },
  {
    name: 'NE',
    description: 'Returns TRUE if two values are not equal',
    args: [
      { name: 'value1' },
      { name: 'value2' },
    ],
  },
  {
    name: 'LT',
    description: 'Returns TRUE if the first value is less than the second',
    args: [
      { name: 'value1' },
      { name: 'value2' },
    ],
  },
  {
    name: 'LTE',
    description: 'Returns TRUE if the first value is less than or equal to the second',
    args: [
      { name: 'value1' },
      { name: 'value2' },
    ],
  },
  {
    name: 'GT',
    description: 'Returns TRUE if the first value is greater than the second',
    args: [
      { name: 'value1' },
      { name: 'value2' },
    ],
  },
  {
    name: 'GTE',
    description: 'Returns TRUE if the first value is greater than or equal to the second',
    args: [
      { name: 'value1' },
      { name: 'value2' },
    ],
  },
  {
    name: 'ISBETWEEN',
    description: 'Returns TRUE if a value is between two values (inclusive by default)',
    args: [
      { name: 'value_to_compare' },
      { name: 'lower_value' },
      { name: 'upper_value' },
      { name: 'lower_value_is_inclusive', optional: true },
      { name: 'upper_value_is_inclusive', optional: true },
    ],
  },
];

const statisticalCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'MEDIAN',
    description: 'Returns the middle number in a series',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'AVERAGE',
    description: 'Returns the average of a series of numbers',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'MIN',
    description: 'Returns the smallest value in a set of numbers',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'MAX',
    description: 'Returns the largest value in a set of numbers',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'COUNT',
    description: 'Counts the number of numeric values',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'COUNTA',
    description: 'Counts the number of non-empty values',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'AVERAGEIF',
    description: 'Returns the average of a range that meets a criterion',
    args: [
      { name: 'criteria_range' },
      { name: 'criterion' },
      { name: 'average_range', optional: true },
    ],
  },
  {
    name: 'AVERAGEIFS',
    description: 'Returns the average of a range that meets multiple criteria',
    args: [
      { name: 'average_range' },
      { name: 'criteria_range1' },
      { name: 'criterion1' },
      { name: 'criteria_range2', optional: true, repeating: true },
      { name: 'criterion2', optional: true, repeating: true },
    ],
  },
  {
    name: 'LARGE',
    description: 'Returns the nth largest value in a data set',
    args: [
      { name: 'data' },
      { name: 'n' },
    ],
  },
  {
    name: 'SMALL',
    description: 'Returns the nth smallest value in a data set',
    args: [
      { name: 'data' },
      { name: 'n' },
    ],
  },
  {
    name: 'MINIFS',
    description: 'Returns the minimum value in a range that meets multiple criteria',
    args: [
      { name: 'min_range' },
      { name: 'criteria_range1' },
      { name: 'criterion1' },
      { name: 'criteria_range2', optional: true, repeating: true },
      { name: 'criterion2', optional: true, repeating: true },
    ],
  },
  {
    name: 'MAXIFS',
    description: 'Returns the maximum value in a range that meets multiple criteria',
    args: [
      { name: 'max_range' },
      { name: 'criteria_range1' },
      { name: 'criterion1' },
      { name: 'criteria_range2', optional: true, repeating: true },
      { name: 'criterion2', optional: true, repeating: true },
    ],
  },
  {
    name: 'RANK',
    description: 'Returns the rank of a value within a data set',
    args: [
      { name: 'value' },
      { name: 'data' },
      { name: 'order', optional: true },
    ],
  },
  {
    name: 'PERCENTILE',
    description: 'Returns the k-th percentile of a data set',
    args: [
      { name: 'data' },
      { name: 'k' },
    ],
  },
  {
    name: 'STDEV',
    description: 'Returns the sample standard deviation',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'STDEVP',
    description: 'Returns the population standard deviation',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'VAR',
    description: 'Returns the sample variance',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'VARP',
    description: 'Returns the population variance',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'MODE',
    description: 'Returns the most frequently occurring value',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'QUARTILE',
    description: 'Returns the quartile of a data set',
    args: [
      { name: 'data' },
      { name: 'quart' },
    ],
  },
  {
    name: 'COUNTUNIQUE',
    description: 'Counts the number of unique values in a list',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'FORECAST',
    description: 'Predicts a y-value for a given x using linear regression',
    args: [
      { name: 'x' },
      { name: 'known_ys' },
      { name: 'known_xs' },
    ],
  },
  {
    name: 'SLOPE',
    description: 'Returns the slope of the linear regression line',
    args: [
      { name: 'known_ys' },
      { name: 'known_xs' },
    ],
  },
  {
    name: 'INTERCEPT',
    description: 'Returns the y-intercept of the linear regression line',
    args: [
      { name: 'known_ys' },
      { name: 'known_xs' },
    ],
  },
  {
    name: 'CORREL',
    description: 'Returns the Pearson correlation coefficient',
    args: [
      { name: 'data_y' },
      { name: 'data_x' },
    ],
  },
  {
    name: 'GEOMEAN',
    description: 'Returns the geometric mean',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'HARMEAN',
    description: 'Returns the harmonic mean',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'AVEDEV',
    description: 'Returns the average absolute deviation from the mean',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'DEVSQ',
    description: 'Returns the sum of squared deviations from the mean',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'TRIMMEAN',
    description: 'Returns the mean of the interior portion of a data set',
    args: [
      { name: 'data' },
      { name: 'percent' },
    ],
  },
  {
    name: 'PERMUT',
    description: 'Returns the number of permutations for a given number of objects',
    args: [
      { name: 'n' },
      { name: 'k' },
    ],
  },
  {
    name: 'AVERAGEA',
    description: 'Returns the average, including text as 0 and booleans',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'MINA',
    description: 'Returns the minimum value, including text as 0 and booleans',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'MAXA',
    description: 'Returns the maximum value, including text as 0 and booleans',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'FISHER',
    description: 'Returns the Fisher transformation',
    args: [
      { name: 'x' },
    ],
  },
  {
    name: 'FISHERINV',
    description: 'Returns the inverse Fisher transformation',
    args: [
      { name: 'y' },
    ],
  },
  {
    name: 'GAMMA',
    description: 'Returns the gamma function value',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'GAMMALN',
    description: 'Returns the natural log of the gamma function',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'NORMDIST',
    description: 'Returns the normal distribution',
    args: [
      { name: 'x' },
      { name: 'mean' },
      { name: 'stdev' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'NORMINV',
    description: 'Returns the inverse of the normal distribution',
    args: [
      { name: 'probability' },
      { name: 'mean' },
      { name: 'stdev' },
    ],
  },
  {
    name: 'LOGNORMAL.DIST',
    description: 'Returns the lognormal distribution',
    args: [
      { name: 'x' },
      { name: 'mean' },
      { name: 'stdev' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'LOGNORMAL.INV',
    description: 'Returns the inverse of the lognormal distribution',
    args: [
      { name: 'probability' },
      { name: 'mean' },
      { name: 'stdev' },
    ],
  },
  {
    name: 'STANDARDIZE',
    description: 'Returns a normalized value (z-score)',
    args: [
      { name: 'x' },
      { name: 'mean' },
      { name: 'stdev' },
    ],
  },
  {
    name: 'WEIBULL.DIST',
    description: 'Returns the Weibull distribution',
    args: [
      { name: 'x' },
      { name: 'alpha' },
      { name: 'beta' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'POISSON.DIST',
    description: 'Returns the Poisson distribution',
    args: [
      { name: 'x' },
      { name: 'mean' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'BINOM.DIST',
    description: 'Returns the binomial distribution probability',
    args: [
      { name: 'successes' },
      { name: 'trials' },
      { name: 'probability' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'EXPON.DIST',
    description: 'Returns the exponential distribution',
    args: [
      { name: 'x' },
      { name: 'lambda' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'CONFIDENCE.NORM',
    description: 'Returns the confidence interval using normal distribution',
    args: [
      { name: 'alpha' },
      { name: 'stdev' },
      { name: 'size' },
    ],
  },
  {
    name: 'CONFIDENCE.T',
    description: 'Returns the confidence interval using t-distribution',
    args: [
      { name: 'alpha' },
      { name: 'stdev' },
      { name: 'size' },
    ],
  },
  {
    name: 'CHISQ.DIST',
    description: 'Returns the chi-squared distribution',
    args: [
      { name: 'x' },
      { name: 'degrees_freedom' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'CHISQ.INV',
    description: 'Returns the inverse of the chi-squared distribution',
    args: [
      { name: 'probability' },
      { name: 'degrees_freedom' },
    ],
  },
  {
    name: 'T.DIST',
    description: 'Returns the Student t-distribution',
    args: [
      { name: 'x' },
      { name: 'degrees_freedom' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'T.INV',
    description: 'Returns the inverse of the Student t-distribution',
    args: [
      { name: 'probability' },
      { name: 'degrees_freedom' },
    ],
  },
  {
    name: 'HYPGEOM.DIST',
    description: 'Returns the hypergeometric distribution',
    args: [
      { name: 'sample_s' },
      { name: 'number_sample' },
      { name: 'population_s' },
      { name: 'number_pop' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'NEGBINOM.DIST',
    description: 'Returns the negative binomial distribution',
    args: [
      { name: 'failures' },
      { name: 'successes' },
      { name: 'probability' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'COVAR',
    description: 'Returns the population covariance of two datasets',
    args: [
      { name: 'data_y' },
      { name: 'data_x' },
    ],
  },
  {
    name: 'COVARIANCE.S',
    description: 'Returns the sample covariance of two datasets',
    args: [
      { name: 'data_y' },
      { name: 'data_x' },
    ],
  },
  {
    name: 'RSQ',
    description: 'Returns the R-squared value of a linear regression',
    args: [
      { name: 'known_ys' },
      { name: 'known_xs' },
    ],
  },
  {
    name: 'STEYX',
    description: 'Returns the standard error of the predicted y-value in a regression',
    args: [
      { name: 'known_ys' },
      { name: 'known_xs' },
    ],
  },
  {
    name: 'PERCENTILE.EXC',
    description: 'Returns the k-th percentile of values using exclusive interpolation',
    args: [
      { name: 'data' },
      { name: 'k' },
    ],
  },
  {
    name: 'QUARTILE.EXC',
    description: 'Returns the exclusive quartile of a dataset',
    args: [
      { name: 'data' },
      { name: 'quart' },
    ],
  },
  {
    name: 'RANK.AVG',
    description: 'Returns the rank of a value with average ranking for ties',
    args: [
      { name: 'value' },
      { name: 'data' },
      { name: 'is_ascending', optional: true },
    ],
  },
  {
    name: 'PERCENTRANK',
    description: 'Returns the percentage rank of a value in a dataset (inclusive)',
    args: [
      { name: 'data' },
      { name: 'x' },
      { name: 'significance', optional: true },
    ],
  },
  {
    name: 'PERCENTRANK.EXC',
    description: 'Returns the percentage rank of a value in a dataset (exclusive)',
    args: [
      { name: 'data' },
      { name: 'x' },
      { name: 'significance', optional: true },
    ],
  },
  {
    name: 'BETA.DIST',
    description: 'Returns the beta distribution probability',
    args: [
      { name: 'x' },
      { name: 'alpha' },
      { name: 'beta' },
      { name: 'cumulative' },
      { name: 'A', optional: true },
      { name: 'B', optional: true },
    ],
  },
  {
    name: 'BETA.INV',
    description: 'Returns the inverse of the beta cumulative distribution',
    args: [
      { name: 'probability' },
      { name: 'alpha' },
      { name: 'beta' },
      { name: 'A', optional: true },
      { name: 'B', optional: true },
    ],
  },
  {
    name: 'F.DIST',
    description: 'Returns the F probability distribution',
    args: [
      { name: 'x' },
      { name: 'deg_freedom1' },
      { name: 'deg_freedom2' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'F.INV',
    description: 'Returns the inverse of the F probability distribution',
    args: [
      { name: 'probability' },
      { name: 'deg_freedom1' },
      { name: 'deg_freedom2' },
    ],
  },
  {
    name: 'GAMMA.DIST',
    description: 'Returns the gamma distribution probability',
    args: [
      { name: 'x' },
      { name: 'alpha' },
      { name: 'beta' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'GAMMA.INV',
    description: 'Returns the inverse of the gamma cumulative distribution',
    args: [
      { name: 'probability' },
      { name: 'alpha' },
      { name: 'beta' },
    ],
  },
  {
    name: 'CHISQ.DIST.RT',
    description: 'Returns the right-tailed chi-squared distribution probability',
    args: [
      { name: 'x' },
      { name: 'degrees_freedom' },
    ],
  },
  {
    name: 'CHISQ.INV.RT',
    description: 'Returns the inverse right-tailed chi-squared distribution',
    args: [
      { name: 'probability' },
      { name: 'degrees_freedom' },
    ],
  },
  {
    name: 'T.DIST.RT',
    description: 'Returns the right-tailed Student t-distribution',
    args: [
      { name: 'x' },
      { name: 'degrees_freedom' },
    ],
  },
  {
    name: 'T.DIST.2T',
    description: 'Returns the two-tailed Student t-distribution',
    args: [
      { name: 'x' },
      { name: 'degrees_freedom' },
    ],
  },
  {
    name: 'T.INV.2T',
    description: 'Returns the inverse two-tailed Student t-distribution',
    args: [
      { name: 'probability' },
      { name: 'degrees_freedom' },
    ],
  },
  {
    name: 'F.DIST.RT',
    description: 'Returns the right-tailed F probability distribution',
    args: [
      { name: 'x' },
      { name: 'deg_freedom1' },
      { name: 'deg_freedom2' },
    ],
  },
  {
    name: 'F.INV.RT',
    description: 'Returns the inverse right-tailed F probability distribution',
    args: [
      { name: 'probability' },
      { name: 'deg_freedom1' },
      { name: 'deg_freedom2' },
    ],
  },
  {
    name: 'BINOM.INV',
    description: 'Returns the smallest value for which the cumulative binomial distribution is >= alpha',
    args: [
      { name: 'trials' },
      { name: 'probability_s' },
      { name: 'alpha' },
    ],
  },
  {
    name: 'NORM.S.DIST',
    description: 'Returns the standard normal distribution probability',
    args: [
      { name: 'z' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'NORM.S.INV',
    description: 'Returns the inverse of the standard normal distribution',
    args: [
      { name: 'probability' },
    ],
  },
  {
    name: 'VARA',
    description: 'Returns the sample variance including text and booleans',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'VARPA',
    description: 'Returns the population variance including text and booleans',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'SKEW',
    description: 'Returns the skewness of a dataset',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'KURT',
    description: 'Returns the excess kurtosis of a dataset',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'PROB',
    description: 'Returns the probability of values in a range between two limits',
    args: [
      { name: 'x_range' },
      { name: 'prob_range' },
      { name: 'lower_limit' },
      { name: 'upper_limit', optional: true },
    ],
  },
  {
    name: 'GROWTH',
    description: 'Calculates predicted exponential growth using existing data',
    args: [
      { name: 'known_y' },
      { name: 'known_x', optional: true },
      { name: 'new_x', optional: true },
    ],
  },
  {
    name: 'TREND',
    description: 'Calculates predicted linear trend values using least squares regression',
    args: [
      { name: 'known_y' },
      { name: 'known_x', optional: true },
      { name: 'new_x', optional: true },
    ],
  },
  {
    name: 'LINEST',
    description: 'Returns the slope of the linear regression line',
    args: [
      { name: 'known_y' },
      { name: 'known_x', optional: true },
    ],
  },
  {
    name: 'LOGEST',
    description: 'Returns the growth rate of an exponential regression',
    args: [
      { name: 'known_y' },
      { name: 'known_x', optional: true },
    ],
  },
  {
    name: 'FREQUENCY',
    description: 'Calculates how often values occur within a range of bins',
    args: [
      { name: 'data_array' },
      { name: 'bins_array' },
    ],
  },
  {
    name: 'MODE.MULT',
    description: 'Returns the most frequently occurring values in a dataset',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'AGGREGATE',
    description: 'Returns an aggregate calculation, ignoring errors and hidden rows',
    args: [
      { name: 'function_num' },
      { name: 'options' },
      { name: 'ref1' },
      { name: 'ref2', optional: true, repeating: true },
    ],
  },
  {
    name: 'PERMUTATIONA',
    description: 'Returns the number of permutations with repetition',
    args: [
      { name: 'n' },
      { name: 'k' },
    ],
  },
  {
    name: 'T.TEST',
    description: 'Returns the probability associated with a Student t-test',
    args: [
      { name: 'range1' },
      { name: 'range2' },
      { name: 'tails' },
      { name: 'type' },
    ],
  },
  {
    name: 'Z.TEST',
    description: 'Returns the one-tailed p-value of a z-test',
    args: [
      { name: 'range' },
      { name: 'value' },
      { name: 'sigma', optional: true },
    ],
  },
  {
    name: 'GAUSS',
    description: 'Returns the probability between 0 and z standard deviations',
    args: [
      { name: 'z' },
    ],
  },
  {
    name: 'PHI',
    description: 'Returns the value of the standard normal density function',
    args: [
      { name: 'x' },
    ],
  },
  {
    name: 'STDEVA',
    description: 'Standard deviation of a sample, including text and logical values',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true },
    ],
  },
  {
    name: 'STDEVPA',
    description: 'Standard deviation of a population, including text and logical values',
    args: [
      { name: 'value1' },
      { name: 'value2', optional: true },
    ],
  },
  {
    name: 'SKEW.P',
    description: 'Returns the population skewness of a distribution',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true },
    ],
  },
  {
    name: 'CHISQ.TEST',
    description: 'Returns the chi-squared test for independence',
    args: [
      { name: 'actual_range' },
      { name: 'expected_range' },
    ],
  },
  {
    name: 'F.TEST',
    description: 'Returns the result of an F-test',
    args: [
      { name: 'array1' },
      { name: 'array2' },
    ],
  },
  {
    name: 'BINOM.DIST.RANGE',
    description: 'Returns the probability of a trial result using a binomial distribution',
    args: [
      { name: 'trials' },
      { name: 'probability_s' },
      { name: 'number_s' },
      { name: 'number_s2', optional: true },
    ],
  },
  {
    name: 'STDEV.S',
    description: 'Returns the sample standard deviation (alias for STDEV)',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'STDEV.P',
    description: 'Returns the population standard deviation (alias for STDEVP)',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'VAR.S',
    description: 'Returns the sample variance (alias for VAR)',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'VAR.P',
    description: 'Returns the population variance (alias for VARP)',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'MODE.SNGL',
    description: 'Returns the most frequently occurring value (alias for MODE)',
    args: [
      { name: 'number1' },
      { name: 'number2', optional: true, repeating: true },
    ],
  },
  {
    name: 'NORM.DIST',
    description: 'Returns the normal distribution (alias for NORMDIST)',
    args: [
      { name: 'x' },
      { name: 'mean' },
      { name: 'stdev' },
      { name: 'cumulative' },
    ],
  },
  {
    name: 'NORM.INV',
    description: 'Returns the inverse of the normal distribution (alias for NORMINV)',
    args: [
      { name: 'probability' },
      { name: 'mean' },
      { name: 'stdev' },
    ],
  },
  {
    name: 'QUARTILE.INC',
    description: 'Returns the quartile of a data set (alias for QUARTILE)',
    args: [
      { name: 'data' },
      { name: 'quart' },
    ],
  },
  {
    name: 'PERCENTILE.INC',
    description: 'Returns the k-th percentile of a data set (alias for PERCENTILE)',
    args: [
      { name: 'data' },
      { name: 'k' },
    ],
  },
  {
    name: 'RANK.EQ',
    description: 'Returns the rank of a value within a data set (alias for RANK)',
    args: [
      { name: 'value' },
      { name: 'data' },
      { name: 'order', optional: true },
    ],
  },
  {
    name: 'PERCENTRANK.INC',
    description: 'Returns the percentage rank of a value in a dataset (alias for PERCENTRANK)',
    args: [
      { name: 'data' },
      { name: 'x' },
      { name: 'significance', optional: true },
    ],
  },
  {
    name: 'COVARIANCE.P',
    description: 'Returns the population covariance of two datasets (alias for COVAR)',
    args: [
      { name: 'data_y' },
      { name: 'data_x' },
    ],
  },
  {
    name: 'FORECAST.LINEAR',
    description: 'Predicts a y-value for a given x using linear regression (alias for FORECAST)',
    args: [
      { name: 'x' },
      { name: 'known_ys' },
      { name: 'known_xs' },
    ],
  },
];

const textCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'TRIM',
    description: 'Removes leading and trailing whitespace from text',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'LEN',
    description: 'Returns the number of characters in a text string',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'LEFT',
    description: 'Returns the leftmost characters from a text string',
    args: [
      { name: 'text' },
      { name: 'num_chars', optional: true },
    ],
  },
  {
    name: 'RIGHT',
    description: 'Returns the rightmost characters from a text string',
    args: [
      { name: 'text' },
      { name: 'num_chars', optional: true },
    ],
  },
  {
    name: 'MID',
    description: 'Returns characters from the middle of a text string',
    args: [
      { name: 'text' },
      { name: 'start_num' },
      { name: 'num_chars' },
    ],
  },
  {
    name: 'CONCATENATE',
    description: 'Joins two or more text strings into one',
    args: [
      { name: 'text1' },
      { name: 'text2' },
      { name: 'text3', optional: true, repeating: true },
    ],
  },
  {
    name: 'FIND',
    description: 'Finds one text value inside another (case-sensitive)',
    args: [
      { name: 'search_for' },
      { name: 'text_to_search' },
      { name: 'starting_at', optional: true },
    ],
  },
  {
    name: 'SEARCH',
    description: 'Finds one text value inside another (case-insensitive)',
    args: [
      { name: 'search_for' },
      { name: 'text_to_search' },
      { name: 'starting_at', optional: true },
    ],
  },
  {
    name: 'TEXTJOIN',
    description: 'Joins text values with a delimiter',
    args: [
      { name: 'delimiter' },
      { name: 'ignore_empty' },
      { name: 'text1' },
      { name: 'text2', optional: true, repeating: true },
    ],
  },
  {
    name: 'LOWER',
    description: 'Converts text to lowercase',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'UPPER',
    description: 'Converts text to uppercase',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'PROPER',
    description: 'Capitalizes each word in text',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'SUBSTITUTE',
    description: 'Replaces existing text with new text in a string',
    args: [
      { name: 'text' },
      { name: 'search_for' },
      { name: 'replace_with' },
      { name: 'occurrence', optional: true },
    ],
  },
  {
    name: 'EXACT',
    description: 'Tests whether two strings are identical (case-sensitive)',
    args: [
      { name: 'text1' },
      { name: 'text2' },
    ],
  },
  {
    name: 'REPLACE',
    description: 'Replaces part of a text string with a different text string',
    args: [
      { name: 'old_text' },
      { name: 'start_num' },
      { name: 'num_chars' },
      { name: 'new_text' },
    ],
  },
  {
    name: 'REPT',
    description: 'Repeats text a given number of times',
    args: [
      { name: 'text' },
      { name: 'number_times' },
    ],
  },
  {
    name: 'T',
    description: 'Returns the text referred to by value',
    args: [
      { name: 'value' },
    ],
  },
  {
    name: 'VALUE',
    description: 'Converts a text string that represents a number to a number',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'TEXT',
    description: 'Formats a number and converts it to text',
    args: [
      { name: 'number' },
      { name: 'format' },
    ],
  },
  {
    name: 'CHAR',
    description: 'Returns the character specified by the code number',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'CODE',
    description: 'Returns a numeric code for the first character in a text string',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'CLEAN',
    description: 'Removes all non-printable characters from text',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'NUMBERVALUE',
    description: 'Converts text to a number in a locale-independent way',
    args: [
      { name: 'text' },
      { name: 'decimal_separator', optional: true },
      { name: 'group_separator', optional: true },
    ],
  },
  {
    name: 'FIXED',
    description: 'Formats a number with a fixed number of decimal places',
    args: [
      { name: 'number' },
      { name: 'decimals', optional: true },
      { name: 'no_commas', optional: true },
    ],
  },
  {
    name: 'DOLLAR',
    description: 'Formats a number as currency with a dollar sign',
    args: [
      { name: 'number' },
      { name: 'decimals', optional: true },
    ],
  },
  {
    name: 'SPLIT',
    description: 'Splits text around a delimiter',
    args: [
      { name: 'text' },
      { name: 'delimiter' },
      { name: 'split_by_each', optional: true },
      { name: 'remove_empty', optional: true },
    ],
  },
  {
    name: 'JOIN',
    description: 'Joins values with a delimiter',
    args: [
      { name: 'delimiter' },
      { name: 'value1' },
      { name: 'value2', optional: true, repeating: true },
    ],
  },
  {
    name: 'REGEXMATCH',
    description: 'Returns whether text matches a regular expression',
    args: [
      { name: 'text' },
      { name: 'regular_expression' },
    ],
  },
  {
    name: 'REGEXEXTRACT',
    description: 'Extracts matching substrings using a regular expression',
    args: [
      { name: 'text' },
      { name: 'regular_expression' },
    ],
  },
  {
    name: 'REGEXREPLACE',
    description: 'Replaces text matching a regular expression',
    args: [
      { name: 'text' },
      { name: 'regular_expression' },
      { name: 'replacement' },
    ],
  },
  {
    name: 'UNICODE',
    description: 'Returns the Unicode code point of the first character',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'UNICHAR',
    description: 'Returns the Unicode character for a code point',
    args: [
      { name: 'number' },
    ],
  },
  {
    name: 'ENCODEURL',
    description: 'Encodes a string for use in a URL',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'TEXTBEFORE',
    description: 'Returns text before a specified delimiter',
    args: [
      { name: 'text' },
      { name: 'delimiter' },
      { name: 'instance_num', optional: true },
    ],
  },
  {
    name: 'TEXTAFTER',
    description: 'Returns text after a specified delimiter',
    args: [
      { name: 'text' },
      { name: 'delimiter' },
      { name: 'instance_num', optional: true },
    ],
  },
  {
    name: 'VALUETOTEXT',
    description: 'Converts a value to text',
    args: [
      { name: 'value' },
      { name: 'format', optional: true },
    ],
  },
  {
    name: 'TEXTSPLIT',
    description: 'Splits text by delimiter into parts',
    args: [
      { name: 'text' },
      { name: 'col_delimiter' },
      { name: 'row_delimiter', optional: true },
      { name: 'ignore_empty', optional: true },
    ],
  },
  {
    name: 'LENB',
    description: 'Returns the number of bytes (UTF-8) in a text string',
    args: [
      { name: 'text' },
    ],
  },
  {
    name: 'LEFTB',
    description: 'Returns the leftmost characters from a text string by byte count',
    args: [
      { name: 'text' },
      { name: 'num_bytes', optional: true },
    ],
  },
  {
    name: 'RIGHTB',
    description: 'Returns the rightmost characters from a text string by byte count',
    args: [
      { name: 'text' },
      { name: 'num_bytes', optional: true },
    ],
  },
  {
    name: 'MIDB',
    description: 'Returns characters from the middle of a text string by byte position',
    args: [
      { name: 'text' },
      { name: 'start_num' },
      { name: 'num_bytes' },
    ],
  },
  {
    name: 'FINDB',
    description: 'Finds one text value inside another by byte position (case-sensitive)',
    args: [
      { name: 'search_for' },
      { name: 'text_to_search' },
      { name: 'starting_at', optional: true },
    ],
  },
  {
    name: 'SEARCHB',
    description: 'Finds one text value inside another by byte position (case-insensitive)',
    args: [
      { name: 'search_for' },
      { name: 'text_to_search' },
      { name: 'starting_at', optional: true },
    ],
  },
  {
    name: 'REPLACEB',
    description: 'Replaces part of a text string by byte position',
    args: [
      { name: 'old_text' },
      { name: 'start_num' },
      { name: 'num_bytes' },
      { name: 'new_text' },
    ],
  },
  {
    name: 'ASC',
    description: 'Converts full-width (double-byte) characters to half-width',
    args: [
      { name: 'text' },
    ],
  },
];

const databaseCatalog: Array<Omit<FunctionInfo, 'category'>> = [
  {
    name: 'DSUM',
    description: 'Sums values in a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DCOUNT',
    description: 'Counts numeric values in a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DCOUNTA',
    description: 'Counts non-empty values in a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DAVERAGE',
    description: 'Averages values in a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DMAX',
    description: 'Returns the maximum value in a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DMIN',
    description: 'Returns the minimum value in a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DPRODUCT',
    description: 'Returns the product of values in a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DGET',
    description: 'Returns a single value from a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DSTDEV',
    description: 'Returns the sample standard deviation of a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DSTDEVP',
    description: 'Returns the population standard deviation of a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DVAR',
    description: 'Returns the sample variance of a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
  {
    name: 'DVARP',
    description: 'Returns the population variance of a database field matching criteria',
    args: [
      { name: 'database' },
      { name: 'field' },
      { name: 'criteria' },
    ],
  },
];

/**
 * FunctionCatalog lists all built-in functions with metadata for autocomplete.
 */
const FunctionCatalogEntries: Partial<
  Record<FunctionCategory, Array<Omit<FunctionInfo, 'category'>>>
> = {
  Date: dateCatalog,
  Engineering: engineeringCatalog,
  Financial: financialCatalog,
  Info: infoCatalog,
  Logical: logicalCatalog,
  Lookup: lookupCatalog,
  Math: mathCatalog,
  Operator: operatorCatalog,
  Statistical: statisticalCatalog,
  Text: textCatalog,
  Database: databaseCatalog,
};


export const FunctionCatalog: FunctionInfo[] = SheetsFunctionCategoryOrder.flatMap(
  (category) =>
    (FunctionCatalogEntries[category] ?? []).map((info) => ({
      ...info,
      category,
    })),
);

/** Strips a trailing index (`number2` -> `number`) to find the arg's base. */
function argBaseName(name: string): string {
  return name.replace(/\d+$/, '');
}

/**
 * Display text for the catalog in every locale. English is derived from the
 * catalog entries themselves; Korean lives in `function-catalog.ko.ts`,
 * keyed by function name, category and argument base name.
 */
export const functionCatalogMessages = defineMessages<{
  categories: Record<FunctionCategory, string>;
  descriptions: Record<string, string>;
  args: Record<string, string>;
}>({
  en: {
    categories: Object.fromEntries(
      SheetsFunctionCategoryOrder.map((category) => [category, category]),
    ) as Record<FunctionCategory, string>,
    descriptions: Object.fromEntries(
      FunctionCatalog.map((info) => [info.name, info.description]),
    ),
    args: Object.fromEntries(
      FunctionCatalog.flatMap((info) =>
        info.args.map((arg) => {
          const base = argBaseName(arg.name);
          return [base, base];
        }),
      ),
    ),
  },
  ko: {
    categories: koFunctionCategories,
    descriptions: koFunctionDescriptions,
    args: koFunctionArgNames,
  },
});

/** The category name shown in the UI for the current locale. */
export function localizeFunctionCategory(category: FunctionCategory): string {
  return functionCatalogMessages().categories[category] ?? category;
}

/** The function description shown in the UI for the current locale. */
export function localizeFunctionDescription(info: FunctionInfo): string {
  return functionCatalogMessages().descriptions[info.name] ?? info.description;
}

/**
 * The argument name shown in signature hints for the current locale. A
 * trailing index is kept, so `number2` becomes `숫자2` in Korean.
 */
export function localizeFunctionArgName(name: string): string {
  const base = argBaseName(name);
  const label = functionCatalogMessages().args[base];
  return label === undefined ? name : label + name.slice(base.length);
}

/**
 * Lists categories in display order for the provided function set.
 */
export function listFunctionCategories(
  functions: readonly FunctionInfo[] = FunctionCatalog,
): FunctionCategory[] {
  const categories = new Set(functions.map((info) => info.category));
  return SheetsFunctionCategoryOrder.filter((category) =>
    categories.has(category),
  );
}

/**
 * `searchFunctions` returns functions whose name starts with the given prefix (case-insensitive).
 */
export function searchFunctions(prefix: string): FunctionInfo[] {
  const upper = prefix.toUpperCase();
  return FunctionCatalog.filter((f) => f.name.startsWith(upper));
}

/**
 * `findFunction` returns a function by exact name (case-insensitive), or undefined.
 */
export function findFunction(name: string): FunctionInfo | undefined {
  const upper = name.toUpperCase();
  return FunctionCatalog.find((f) => f.name === upper);
}

/**
 * `Arity` describes the legal argument-count window of a function. `max` is
 * `Infinity` when any tail is repeating. `step` is the count of contiguous
 * trailing repeating args (1 for SUM, 2 for SUMIFS-style pairs) — extra
 * args beyond `min` must arrive in multiples of `step`.
 */
export type Arity = {
  min: number;
  max: number;
  step: number;
};

/**
 * `getArity` derives the arity directly from the function's `args`
 * definition so there is no second source of truth to drift from.
 */
export function getArity(info: FunctionInfo): Arity {
  const args = info.args;
  const min = args.filter((a) => !a.optional).length;
  let trailingRepeating = 0;
  for (let i = args.length - 1; i >= 0 && args[i].repeating; i--) {
    trailingRepeating++;
  }
  const max = trailingRepeating > 0 ? Infinity : args.length;
  const step = trailingRepeating;
  return { min, max, step };
}

/**
 * `isValidArity` returns true when `argCount` is in the function's
 * declared min/max window. We deliberately ignore `step` here: some
 * variadic tails (SWITCH's `[case_or_default, value, ...]`) allow a
 * trailing lone arg, so an even/odd parity check would be too strict.
 * Functions that need pairwise validation enforce it themselves.
 */
export function isValidArity(info: FunctionInfo, argCount: number): boolean {
  const { min, max } = getArity(info);
  return argCount >= min && argCount <= max;
}

/**
 * `formatSignature` renders a function signature like `SUM(number1, [number2, ...])`.
 * A `repeating` arg yields `name, ...` inside its (possibly optional) brackets,
 * so each variadic slot is presented as one optional repeating placeholder.
 * Argument names are shown in the current locale; the function name is not.
 */
export function formatSignature(info: FunctionInfo): string {
  const args = info.args.map((a) => {
    let s = localizeFunctionArgName(a.name);
    if (a.repeating) {
      s += ', ...';
    }
    return a.optional ? `[${s}]` : s;
  });
  return `${info.name}(${args.join(', ')})`;
}
