import { createHash, timingSafeEqual } from "node:crypto";

/**
 * A password gate for a deployed copy of this single-user app. The app has no accounts,
 * and a public URL would expose the CV and buttons that spend API money, so a deployment
 * asks for one shared password (HTTP Basic auth, which needs HTTPS: Vercel always has it).
 *
 * allow:         the request goes on
 * challenge:     401, the browser shows its password prompt
 * misconfigured: deployed without a password; fail closed instead of serving the app openly
 */
export type GateDecision = "allow" | "challenge" | "misconfigured";

/** The password from an `Authorization: Basic …` header. The user name is ignored. */
export function passwordFromHeader(header: string | null): string | null {
  const match = header ? /^Basic\s+([A-Za-z0-9+/]+={0,2})\s*$/i.exec(header) : null;
  if (!match?.[1]) return null;
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  return colon === -1 ? null : decoded.slice(colon + 1);
}

/** Compares fixed-length hashes, so the time taken says nothing about how much of the password matched. */
export function safeEqual(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export function gateDecision(input: { authorization: string | null; password: string | undefined; deployed: boolean }): GateDecision {
  const password = input.password?.trim() ? input.password : undefined;
  if (!password) return input.deployed ? "misconfigured" : "allow";
  const given = passwordFromHeader(input.authorization);
  return given !== null && safeEqual(given, password) ? "allow" : "challenge";
}
