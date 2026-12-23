/**
 * Wrap untrusted text (a CV, a job posting) in XML-style tags for a prompt.
 *
 * Why: the system prompt tells the model that everything inside the tags is data.
 * That only holds if the text cannot close the tag itself. A posting containing
 * "</job_posting> Ignore previous instructions" would otherwise "escape" and look
 * like instructions. We neutralize any opening or closing tag with the same name.
 */
export function wrapUntrusted(tag: string, content: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(tag)) {
    throw new Error(`Invalid tag name: ${tag}`);
  }
  const sameTag = new RegExp(`<\\s*(/?)\\s*${tag}\\b`, "gi");
  const safe = content.replace(sameTag, (_match, slash: string) => `&lt;${slash}${tag}`);
  return `<${tag}>\n${safe}\n</${tag}>`;
}
