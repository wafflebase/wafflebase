import type JSZip from 'jszip';
import {
  parsePartRelationships,
  relationshipsPathFor,
  resolvePartTarget,
} from './xlsx-drawings';
import { tryParseXml } from './xlsx-xml';

/** A part of the file, or undefined when it is missing or damaged. */
export async function readXml(
  zip: JSZip,
  path: string,
): Promise<Document | undefined> {
  try {
    const xml = await zip.file(path)?.async('string');
    return xml ? tryParseXml(xml) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Paths of the parts `partPath` refers to by a type that ends in `suffix`. The
 * start of a type differs between the transitional and strict formats.
 */
export async function relatedParts(
  zip: JSZip,
  partPath: string,
  suffixes: string[],
): Promise<string[][]> {
  let xml: string | undefined;
  try {
    xml = await zip.file(relationshipsPathFor(partPath))?.async('string');
  } catch {
    xml = undefined;
  }
  const rels = [...parsePartRelationships(xml).values()].filter(
    (rel) => !rel.external,
  );
  return suffixes.map((suffix) => [
    ...new Set(
      rels
        .filter((rel) => rel.type.endsWith(suffix))
        .map((rel) => resolvePartTarget(partPath, rel.target)),
    ),
  ]);
}
