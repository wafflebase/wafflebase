import { documentsApiMessages } from "./documents.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import type { Document } from "@/types/documents";

/**
 * Copy one of the homepage's live demo documents into a workspace the caller
 * belongs to ("Copy to my workspace", docs/design/onboarding.md). The backend
 * accepts only its configured demo tokens.
 */
export async function copyDemoDocument(
  token: string,
  workspaceId: string,
): Promise<Document> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/demo/copy`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, workspaceId }),
    },
  );
  await assertOk(response, documentsApiMessages().copyDemoFailed);
  return response.json();
}
