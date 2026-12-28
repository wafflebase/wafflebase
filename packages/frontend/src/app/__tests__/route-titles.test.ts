// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { routeTitle } from "@/app/route-titles";

describe("routeTitle", () => {
  it("names the documents list at its own route", () => {
    expect(routeTitle("/w/acme/documents").title).toBe("Documents");
  });

  it("names a settings sub-page", () => {
    expect(routeTitle("/w/acme/settings/audit-log").title).toBe("Audit log");
  });

  it("keeps a title for the home's instant before it redirects", () => {
    expect(routeTitle("/w/acme").title).toBe("Documents");
  });
});
