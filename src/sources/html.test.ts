import { describe, expect, it } from "vitest";
import { encodedHtmlToText, firstLine, htmlToText, tidyText } from "./html";

describe("htmlToText", () => {
  it("keeps paragraphs and line breaks, and decodes entities", () => {
    expect(htmlToText("<p>Hello&nbsp;&amp; welcome</p><p>Line one<br/>Line two</p>")).toBe(
      "Hello & welcome\n\nLine one\nLine two",
    );
  });

  it("renders lists as dash bullets, also when items wrap paragraphs", () => {
    expect(htmlToText("<ul>\n<li>One</li>\n<li><p>Two</p></li>\n</ul>")).toBe("- One\n- Two");
  });

  it("drops scripts, styles and comments", () => {
    expect(htmlToText("<style>p{}</style><p>Kept<!-- hidden --></p><script>alert('x')</script>")).toBe("Kept");
  });

  it("keeps escaped angle brackets as text instead of treating them as tags", () => {
    expect(htmlToText("<p>Use &lt;Suspense&gt; &amp;&amp; RSC</p>")).toBe("Use <Suspense> && RSC");
  });

  it("does not decode twice inside link labels", () => {
    expect(htmlToText('<a href="https://example.com">A &amp;lt; B</a>')).toBe("A &lt; B (https://example.com)");
  });

  it("shows link targets the visible text hides", () => {
    expect(htmlToText('<a href="https://example.com/jobs">Apply here</a>')).toBe("Apply here (https://example.com/jobs)");
    expect(htmlToText('<a href="https://example.com/jobs">https://example.com/jobs</a>')).toBe("https://example.com/jobs");
    expect(htmlToText('<a href="https://example.com/careers/long-role">https://example.com/careers/lo...</a>')).toBe(
      "https://example.com/careers/long-role",
    );
    expect(htmlToText('<a href="mailto:jobs@example.com">jobs@example.com</a>')).toBe("jobs@example.com");
    // Non-web targets are dropped, only the label stays.
    expect(htmlToText('<a href="javascript:void(0)">Click</a>')).toBe("Click");
  });

  it("decodes Greenhouse's entity-encoded HTML once before converting", () => {
    expect(encodedHtmlToText("&lt;p&gt;Rust &amp;amp; Go&lt;/p&gt;")).toBe("Rust & Go");
  });
});

describe("text helpers", () => {
  it("tidies whitespace but keeps one blank line between paragraphs", () => {
    expect(tidyText("  a   b \r\n\r\n\r\n\tc  ")).toBe("a b\n\nc");
  });

  it("takes the first non-empty line, shortened", () => {
    expect(firstLine("\n\n  Title line  \nBody")).toBe("Title line");
    expect(firstLine("x".repeat(10), 5)).toBe("xxxx…");
    expect(firstLine("   ")).toBeNull();
  });
});
