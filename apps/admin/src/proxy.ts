import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/session";

// Keeps the staff sign-in fresh and sends signed-out visitors to /login. The day screens, their
// /api/day routes and /api/report-media are not redirected (lib/proxy-paths.ts): each of them checks
// who is asking itself, on every request. This layer never grants access to anything.
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Everything except static files, the robots file and the health check.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|robots.txt|api/health).*)"],
};
