import { NextResponse, type NextRequest } from "next/server";
import { gateDecision } from "@/lib/basic-auth";

/**
 * Runs before every page, Server Action and route handler. Locally, with no APP_PASSWORD,
 * it lets everything through. On Vercel (which sets VERCEL=1) it requires APP_PASSWORD,
 * and refuses to serve the app at all if that variable is missing.
 *
 * It reads process.env directly instead of the Zod-validated env, so a missing API key
 * cannot break the gate: it needs only these two variables.
 */
export function proxy(request: NextRequest) {
  const decision = gateDecision({
    authorization: request.headers.get("authorization"),
    password: process.env.APP_PASSWORD,
    deployed: Boolean(process.env.VERCEL),
  });
  if (decision === "allow") return NextResponse.next();
  if (decision === "misconfigured") {
    return new NextResponse("This deployment has no APP_PASSWORD. Set it in the project's environment variables and redeploy.", { status: 503 });
  }
  return new NextResponse("Password required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Job Copilot", charset="UTF-8"' },
  });
}

export const config = {
  // Everything except build assets, which hold no data.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
