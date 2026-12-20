import { BadRequestException } from '@nestjs/common';
import {
  normalizeConditionalFormatRule,
  normalizeDataValidationRule,
} from '@wafflebase/sheets';
import type {
  ConditionalFormatRule,
  DataValidationRule,
} from '@wafflebase/sheets';

function extractRules(body: unknown): unknown[] {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('body must be an object { rules: [...] }');
  }
  const rules = (body as Record<string, unknown>).rules;
  if (!Array.isArray(rules)) {
    throw new BadRequestException("'rules' must be an array");
  }
  return rules;
}

/**
 * Run an engine normalizer on one rule, answering 400 when the rule is not a
 * plain object or the normalizer rejects it. The normalizers read fields off
 * the rule, so a `null` (or a string, number or array) must be refused
 * before they run rather than crash into a 500.
 */
function normalizeRule<T>(
  raw: unknown,
  normalize: (rule: T) => T | null | undefined,
  message: string,
): T {
  let normalized: T | null | undefined;
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    try {
      normalized = normalize(raw as T);
    } catch {
      normalized = undefined;
    }
  }
  if (!normalized) throw new BadRequestException(message);
  return normalized;
}

/**
 * Validate a `{ rules: ConditionalFormatRule[] }` body. Each rule is run
 * through the sheets-engine `normalizeConditionalFormatRule` (the same
 * validator the editor uses), which returns `undefined` for an invalid rule;
 * those are rejected with a 400. The normalized (plain) rules are returned.
 */
export function parseConditionalFormats(
  body: unknown,
): ConditionalFormatRule[] {
  return extractRules(body).map((raw, i) =>
    normalizeRule<ConditionalFormatRule>(
      raw,
      normalizeConditionalFormatRule,
      `rules[${i}] is not a valid conditional format rule`,
    ),
  );
}

/** Validate a `{ rules: DataValidationRule[] }` body via the engine normalizer. */
export function parseDataValidations(body: unknown): DataValidationRule[] {
  return extractRules(body).map((raw, i) =>
    normalizeRule<DataValidationRule>(
      raw,
      normalizeDataValidationRule,
      `rules[${i}] is not a valid data validation rule`,
    ),
  );
}

/**
 * Validate a `{ rule: ConditionalFormatRule }` body for appending one
 * conditional format, with the same normalizer `parseConditionalFormats` uses.
 */
export function parseConditionalFormatEntry(
  body: unknown,
): ConditionalFormatRule {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('body must be an object { rule: {...} }');
  }
  const rule = (body as Record<string, unknown>).rule;
  if (rule === undefined) {
    throw new BadRequestException("'rule' is required");
  }
  return parseConditionalFormats({ rules: [rule] })[0];
}
