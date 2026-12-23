/**
 * Companies whose public job boards we read (Greenhouse, Lever, Ashby).
 *
 * Picked for remote-friendly hiring and web, developer-tools or AI products. Every
 * token was checked against the live board API on 2026-12-23 (job count and how many
 * postings look remote at that date). Boards change: `pnpm ingest --dry-run` fetches
 * every board without writing to the database and reports the ones that fail or are empty.
 */

export const ATS_SOURCES = ["greenhouse", "lever", "ashby"] as const;
export type AtsSource = (typeof ATS_SOURCES)[number];

export interface Company {
  /** Display name, used as the company when the board does not state one. */
  name: string;
  ats: AtsSource;
  /** Board token: the path segment in the board URL, e.g. boards.greenhouse.io/<token>. */
  token: string;
}

export const COMPANIES: readonly Company[] = [
  // Greenhouse: boards-api.greenhouse.io/v1/boards/<token>/jobs
  { name: "GitLab", ats: "greenhouse", token: "gitlab" }, // 232 jobs, 219 remote
  { name: "Grafana Labs", ats: "greenhouse", token: "grafanalabs" }, // 97, all remote
  { name: "Mozilla", ats: "greenhouse", token: "mozilla" }, // 129, all remote
  { name: "Wikimedia Foundation", ats: "greenhouse", token: "wikimedia" }, // 17, all remote
  { name: "Canonical", ats: "greenhouse", token: "canonical" }, // 319, listed as "Home based"
  { name: "Tailscale", ats: "greenhouse", token: "tailscale" }, // 97, 83 remote
  { name: "Dropbox", ats: "greenhouse", token: "dropbox" }, // 80, all remote
  { name: "Twilio", ats: "greenhouse", token: "twilio" }, // 110, 108 remote
  { name: "Vercel", ats: "greenhouse", token: "vercel" }, // 81, 7 remote
  { name: "Bitwarden", ats: "greenhouse", token: "bitwarden" }, // 23, 15 remote
  { name: "Datadog", ats: "greenhouse", token: "datadog" }, // 384, 71 remote
  { name: "Anthropic", ats: "greenhouse", token: "anthropic" }, // 737, 62 remote

  // Lever: api.lever.co/v0/postings/<token>
  { name: "Metabase", ats: "lever", token: "metabase" }, // 21, all remote
  { name: "Toptal", ats: "lever", token: "toptal" }, // 17, all remote
  { name: "JumpCloud", ats: "lever", token: "jumpcloud" }, // 29, all remote
  { name: "Sonatype", ats: "lever", token: "sonatype" }, // 17, 11 remote
  { name: "Superside", ats: "lever", token: "superside" }, // 11, 10 remote
  { name: "Kinsta", ats: "lever", token: "kinsta" }, // 4, all remote

  // Ashby: api.ashbyhq.com/posting-api/job-board/<token>
  { name: "PostHog", ats: "ashby", token: "posthog" }, // 6, all remote
  { name: "Supabase", ats: "ashby", token: "supabase" }, // 78, 56 remote
  { name: "Linear", ats: "ashby", token: "linear" }, // 32, all remote
  { name: "n8n", ats: "ashby", token: "n8n" }, // 76, all remote
  { name: "Sanity", ats: "ashby", token: "sanity" }, // 35, all remote
  { name: "1Password", ats: "ashby", token: "1password" }, // 60, all remote
  { name: "ElevenLabs", ats: "ashby", token: "elevenlabs" }, // 74, 63 remote
  { name: "Cohere", ats: "ashby", token: "cohere" }, // 137, 126 remote
  { name: "LiveKit", ats: "ashby", token: "livekit" }, // 29, all remote
  { name: "Teleport", ats: "ashby", token: "goteleport" }, // 31, all remote
  { name: "LangChain", ats: "ashby", token: "langchain" }, // 100, 32 remote
  { name: "Railway", ats: "ashby", token: "railway" }, // 7, all remote
];

export function companiesFor(ats: AtsSource): Company[] {
  return COMPANIES.filter((company) => company.ats === ats);
}
