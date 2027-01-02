import { useQuery } from "@tanstack/react-query";
import type { FieldList } from "@wafflebase/docs";
import { fetchFieldList } from "@/api/documents";

/**
 * The field list of the document: null for one that is no form, and undefined
 * while that is not known, also when it could not be read.
 */
export function useFieldList(
  documentId: string,
  token?: string,
): FieldList | null | undefined {
  const { data } = useQuery({
    queryKey: ["field-list", documentId, token ?? null],
    queryFn: () => fetchFieldList(documentId, token),
    // Only publishing a form writes it, never an edit.
    staleTime: Infinity,
    // Previews of the document wait for the answer.
    refetchInterval: ({ state }) => (state.status === "error" ? 60_000 : false),
  });
  return data;
}
