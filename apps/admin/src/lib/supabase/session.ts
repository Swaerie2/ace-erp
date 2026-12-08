import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfig } from "@/lib/env";
import { isSelfCheckedPath } from "@/lib/proxy-paths";

/**
 * Runs before every page. It keeps the sign-in fresh and sends anyone who is not signed in to
 * the login page, except on the few addresses that check who is asking themselves (see
 * lib/proxy-paths.ts: the day screens, used by handed-over phones with no staff sign-in, and the
 * report media route). Those still get the sign-in kept fresh; they just are not redirected.
 *
 * This is a convenience layer only. Every page and every action ALSO checks who is asking
 * (see lib/auth.ts), because this layer alone must never be what protects staff data.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { url, key } = supabaseConfig();

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  // getUser() asks the sign-in system to confirm the session is genuine.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const isLoginPage = path === "/login";

  if (!user && !isLoginPage && !isSelfCheckedPath(path)) {
    const redirect = NextResponse.redirect(new URL("/login", request.url));
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  return response;
}
