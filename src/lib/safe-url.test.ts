import { describe, expect, it } from "vitest";
import { safeExternalUrl } from "./safe-url";

describe("safeExternalUrl", () => {
  it("keeps http and https URLs", () => {
    expect(safeExternalUrl("https://example.com/jobs/1")).toBe("https://example.com/jobs/1");
    expect(safeExternalUrl("http://example.com")).toBe("http://example.com/");
  });

  it("rejects script URLs, other schemes and junk", () => {
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeExternalUrl("mailto:jobs@example.com")).toBeNull();
    expect(safeExternalUrl("not a url")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
  });
});
