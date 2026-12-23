import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractPdfText, looksLikePdf, normalizeExtractedText, PdfTextError } from "./extract-text";

const samplePdf = () => new Uint8Array(readFileSync("tests/fixtures/pdf/sample-cv.pdf"));

describe("extractPdfText", () => {
  it("extracts the text layer from a CV PDF", async () => {
    const { text, pages } = await extractPdfText(samplePdf());
    expect(pages).toBe(1);
    expect(text).toContain("Senior Full-Stack Engineer");
    expect(text).toContain("500+ paying users");
    expect(text).toContain("RAG");
  });

  it("rejects files that are not PDFs", async () => {
    const notPdf = new TextEncoder().encode("Just some text pretending to be a CV".repeat(20));
    await expect(extractPdfText(notPdf)).rejects.toBeInstanceOf(PdfTextError);
  });

  it("reports a damaged PDF as a PdfTextError, not a crash", async () => {
    const broken = new TextEncoder().encode(`%PDF-1.4\n${"garbage ".repeat(100)}`);
    await expect(extractPdfText(broken)).rejects.toBeInstanceOf(PdfTextError);
  });

  it("rejects files above the size limit", async () => {
    const huge = new Uint8Array(6 * 1024 * 1024);
    huge.set(new TextEncoder().encode("%PDF-1.4"));
    await expect(extractPdfText(huge)).rejects.toThrow(/larger than 5 MB/);
  });
});

describe("looksLikePdf", () => {
  it("checks the %PDF- magic bytes", () => {
    expect(looksLikePdf(samplePdf())).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("hello world"))).toBe(false);
  });
});

describe("normalizeExtractedText", () => {
  it("collapses layout whitespace but keeps paragraph breaks", () => {
    const raw = "Line  one\t\twith   gaps \r\n\r\n\r\n\r\n  Line two\u0000 ";
    expect(normalizeExtractedText(raw)).toBe("Line one with gaps\n\nLine two");
  });
});
