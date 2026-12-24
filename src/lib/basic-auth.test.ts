import { describe, expect, it } from "vitest";
import { gateDecision, passwordFromHeader, safeEqual } from "./basic-auth";

const basic = (credentials: string) => `Basic ${Buffer.from(credentials, "utf8").toString("base64")}`;

describe("passwordFromHeader", () => {
  it("reads the password and ignores the user name", () => {
    expect(passwordFromHeader(basic("me:s3cret"))).toBe("s3cret");
    expect(passwordFromHeader(basic(":s3cret"))).toBe("s3cret");
  });

  it("keeps colons that belong to the password", () => {
    expect(passwordFromHeader(basic("me:a:b:c"))).toBe("a:b:c");
  });

  it("rejects missing, malformed and non-Basic headers", () => {
    expect(passwordFromHeader(null)).toBeNull();
    expect(passwordFromHeader("")).toBeNull();
    expect(passwordFromHeader("Bearer abc")).toBeNull();
    expect(passwordFromHeader("Basic not base64!")).toBeNull();
    expect(passwordFromHeader(basic("no-colon"))).toBeNull();
  });
});

describe("safeEqual", () => {
  it("compares strings of any length", () => {
    expect(safeEqual("correct horse", "correct horse")).toBe(true);
    expect(safeEqual("correct", "correct horse")).toBe(false);
    expect(safeEqual("", "x")).toBe(false);
  });
});

describe("gateDecision", () => {
  it("lets everything through locally when no password is set", () => {
    expect(gateDecision({ authorization: null, password: undefined, deployed: false })).toBe("allow");
    expect(gateDecision({ authorization: null, password: "  ", deployed: false })).toBe("allow");
  });

  it("fails closed on a deployment without a password", () => {
    expect(gateDecision({ authorization: null, password: undefined, deployed: true })).toBe("misconfigured");
    expect(gateDecision({ authorization: basic("me:anything"), password: "", deployed: true })).toBe("misconfigured");
  });

  it("asks for the password until the right one is sent", () => {
    const password = "long shared secret";
    expect(gateDecision({ authorization: null, password, deployed: true })).toBe("challenge");
    expect(gateDecision({ authorization: basic("me:wrong"), password, deployed: true })).toBe("challenge");
    expect(gateDecision({ authorization: basic(`me:${password}`), password, deployed: true })).toBe("allow");
    // A password set locally is enforced too, so the gate can be tried before deploying.
    expect(gateDecision({ authorization: null, password, deployed: false })).toBe("challenge");
  });
});
