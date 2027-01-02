import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchFieldList = vi.hoisted(() => vi.fn());
vi.mock("@/api/documents", () => ({ fetchFieldList }));

import { useFieldList } from "./use-field-list";

const mount = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderHook(() => useFieldList("d1"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
};

// The preview of a document is uploaded only for `null`: a form that is not
// known to be one yet must not have its identity numbers in a picture.
describe("useFieldList", () => {
  beforeEach(() => {
    fetchFieldList.mockReset();
  });

  it("is null only for a document known to be no form", async () => {
    fetchFieldList.mockResolvedValue(null);
    const { result } = mount();
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBeNull());
  });

  it("is undefined where the list could not be read", async () => {
    fetchFieldList.mockRejectedValue(new Error("offline"));
    const { result } = mount();
    await waitFor(() => expect(fetchFieldList).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current).toBeUndefined();
  });
});
