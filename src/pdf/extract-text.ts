import { extractText, getDocumentProxy } from "unpdf";

export const MAX_PDF_BYTES = 5 * 1024 * 1024;
/** Below this, the PDF most likely has no text layer (a scan or an exported image). */
export const MIN_TEXT_CHARS = 200;

export class PdfTextError extends Error {
  override name = "PdfTextError";
}

/**
 * Collapse layout whitespace from PDF text extraction into readable lines.
 * Fewer junk tokens means lower LLM cost and cleaner input.
 */
export function normalizeExtractedText(text: string): string {
  return text
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function looksLikePdf(bytes: Uint8Array): boolean {
  // Every PDF starts with "%PDF-".
  return bytes.length > 5 && String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
}

/**
 * PDF → plain text with unpdf (a serverless build of Mozilla's PDF.js).
 * Text-layer extraction only: scanned CVs without OCR are rejected with a clear message.
 */
export async function extractPdfText(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  if (bytes.length > MAX_PDF_BYTES) {
    throw new PdfTextError(`The PDF is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.`);
  }
  if (!looksLikePdf(bytes)) {
    throw new PdfTextError("The file is not a PDF.");
  }

  let raw: string;
  let pages: number;
  try {
    // PDF.js may detach the buffer it is given, so pass a copy.
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const result = await extractText(pdf, { mergePages: true });
    raw = result.text;
    pages = result.totalPages;
  } catch (error) {
    // Only translate PDF.js's own "bad file" errors. Anything else (e.g. a runtime
    // problem) is rethrown, so it is not misreported as a broken PDF.
    const name = error instanceof Error ? error.name : "";
    if (name === "PasswordException") {
      throw new PdfTextError("The PDF is password-protected. Export it without a password.");
    }
    if (["InvalidPDFException", "MissingPDFException", "FormatError"].includes(name)) {
      throw new PdfTextError("The PDF could not be read. It may be damaged.");
    }
    throw error;
  }

  const text = normalizeExtractedText(raw);
  if (text.length < MIN_TEXT_CHARS) {
    throw new PdfTextError(
      "Almost no text was found in the PDF. It is probably a scan or an image; export the CV as a text PDF.",
    );
  }
  return { text, pages };
}
