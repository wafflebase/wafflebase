import { useQuery } from "@tanstack/react-query";
import type { FieldList } from "@wafflebase/docs";
import { fetchFieldList } from "@/api/documents";

/** The field list of the document, or null while loading and for no form. */
export function useFieldList(documentId: string, token?: string): FieldList | null {
  const { data } = useQuery({
    queryKey: ["field-list", documentId, token ?? null],
    queryFn: () => fetchFieldList(documentId, token),
    retry: false,
    // Only publishing a form writes it, never an edit.
    staleTime: Infinity,
  });
  return data ?? null;
}
