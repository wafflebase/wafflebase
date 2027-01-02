import type { FieldList, PersonField } from "@wafflebase/docs";

/**
 * What the form still needs: the required fields that are blank, then the
 * groups of which one answer is needed and none is there. A field that cannot
 * be read may well be filled, and a signature has no blank to look at, so
 * neither counts.
 */
export function missingFields(
  list: Pick<FieldList, "atLeastOne">,
  fields: PersonField[],
): { required: string[]; oneOf: string[][] } {
  const blank = new Set(
    fields.filter((field) => field.filled === false).map((field) => field.id),
  );
  return {
    required: fields
      .filter((field) => field.required && blank.has(field.id))
      .map((field) => field.id),
    oneOf: (list.atLeastOne ?? []).filter((group) =>
      group.every((id) => blank.has(id)),
    ),
  };
}

/** Fields under the heading the form gives them, in the form's order. */
export function groupFields(
  fields: PersonField[],
): { name?: string; fields: PersonField[] }[] {
  const groups: { name?: string; fields: PersonField[] }[] = [];
  for (const field of fields) {
    const last = groups[groups.length - 1];
    if (last && last.name === field.group) last.fields.push(field);
    else groups.push({ name: field.group, fields: [field] });
  }
  return groups;
}

/** An answer as words, for a reader who cannot change it. */
export function answerText(field: PersonField): string {
  const { value } = field;
  if (value === null) return "";
  if (typeof value === "string") return value;
  return value
    .map((part) =>
      typeof part === "string"
        ? part
        : (field.columns ?? [])
            .flatMap(({ id, label }) => (part[id] ? [`${label}: ${part[id]}`] : []))
            .join(" · "),
    )
    .join(field.type === "rows" ? "\n" : ", ");
}
