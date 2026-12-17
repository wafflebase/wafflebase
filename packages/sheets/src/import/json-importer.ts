import type { ImportedSheet } from './imported-sheet';
import { importRecordsAsSheet, type ImportedRecord } from './record-importer';
import { sheetsImportMessages } from './messages';

export type JsonImportMode = 'auto' | 'ndjson';

export type JsonImportOptions = {
  sheetName: string;
  mode?: JsonImportMode;
};

type JsonRecord = ImportedRecord;

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function noRecordsError(): Error {
  return new Error(sheetsImportMessages().errors.noRecords('JSON'));
}

function recordsFromParsedJson(parsed: unknown): JsonRecord[] {
  if (isJsonRecord(parsed)) {
    return [parsed];
  }

  if (!Array.isArray(parsed)) {
    throw new Error(sheetsImportMessages().errors.jsonShape);
  }
  if (parsed.length === 0) {
    throw noRecordsError();
  }

  return parsed.map((value, index) => {
    if (!isJsonRecord(value)) {
      throw new Error(
        sheetsImportMessages().errors.jsonRecordNotObject(index + 1),
      );
    }
    return value;
  });
}

function parseNdjson(text: string): JsonRecord[] {
  const records: JsonRecord[] = [];
  const lines = text.split(/\r\n|\n|\r/);

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      throw new Error(
        sheetsImportMessages().errors.ndjsonInvalid(index + 1, detail),
      );
    }

    if (!isJsonRecord(parsed)) {
      throw new Error(
        sheetsImportMessages().errors.ndjsonLineNotObject(index + 1),
      );
    }
    records.push(parsed);
  });

  if (records.length === 0) {
    throw noRecordsError();
  }
  return records;
}

function parseRecords(text: string, mode: JsonImportMode): JsonRecord[] {
  const withoutBom = text.replace(/^\uFEFF/, '');
  if (!withoutBom.trim()) {
    throw noRecordsError();
  }

  if (mode === 'ndjson') {
    return parseNdjson(withoutBom);
  }

  try {
    return recordsFromParsedJson(JSON.parse(withoutBom));
  } catch (error) {
    if (error instanceof SyntaxError) {
      return parseNdjson(withoutBom);
    }
    throw error;
  }
}

export function importJsonText(
  text: string,
  options: JsonImportOptions,
): ImportedSheet {
  const records = parseRecords(text, options.mode ?? 'auto');
  return importRecordsAsSheet(records, {
    sheetName: options.sheetName,
    fallbackName: sheetsImportMessages().names.importedJson,
    formatName: 'JSON',
  });
}
