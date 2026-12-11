// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { isInviteReturn, loginPathFor } from "../login-path";

describe("loginPathFor", () => {
  it("carries the deep link, query and fragment as returnTo", () => {
    const path = loginPathFor({
      pathname: "/invite/abc",
      search: "?x=1",
      hash: "#y",
    });
    expect(path.startsWith("/login?returnTo=")).toBe(true);
    expect(new URL(path, "http://h").searchParams.get("returnTo")).toBe(
      "/invite/abc?x=1#y",
    );
  });

  it("adds nothing for the root", () => {
    expect(loginPathFor({ pathname: "/" })).toBe("/login");
  });
});

describe("isInviteReturn", () => {
  it("recognises only invite paths", () => {
    expect(isInviteReturn("/invite/abc")).toBe(true);
    expect(isInviteReturn("/w/acme")).toBe(false);
    expect(isInviteReturn(null)).toBe(false);
  });
});
