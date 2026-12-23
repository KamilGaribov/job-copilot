import { getDb } from "@/db/client";
import { markAppliedFromOpen } from "@/db/queries/applications";
import { markJobOpened } from "@/db/queries/jobs";
import { safeExternalUrl } from "@/lib/safe-url";

/**
 * GET /jobs/123/open: remember that the posting was opened, then send the browser to it.
 *
 * Every "open posting" link in the app points here instead of at the posting itself, so
 * a click, a middle-click and "open in new tab" are all recorded, with no JavaScript.
 * For this user, opening a posting means applying to it, so the job's application is
 * moved to "applied" (with a follow-up date) at the same time.
 *
 * A GET with a side effect is normally avoided, because crawlers and link previews follow
 * GET links. This app runs locally for one user, and the effect (a timestamp and an
 * application status) can be undone on /jobs/123.
 *
 * Not an open redirect: the target is the URL stored for the job, never a request
 * parameter, and only http(s) URLs are followed.
 */
export async function GET(_request: Request, ctx: RouteContext<"/jobs/[id]/open">) {
  const { id } = await ctx.params;
  const jobId = Number(id);
  if (!Number.isInteger(jobId) || jobId <= 0) return new Response("Not found", { status: 404 });

  const db = getDb();
  const target = safeExternalUrl(await markJobOpened(db, jobId));
  if (!target) return new Response("This job has no posting link.", { status: 404 });
  await markAppliedFromOpen(db, jobId);
  return Response.redirect(target, 302);
}
