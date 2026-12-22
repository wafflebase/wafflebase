import type { ContractCase } from './types';

/** A 1x1 PNG: upload_image refuses bytes that are not the image they claim. */
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Fixtures for tools-v1-contract.spec.ts, keyed by tool name. */
export const FIXTURES: Record<string, ContractCase[]> = {
  upload_image: [{ args: { data: PNG_1X1, mime_type: 'image/png' } }],
};
