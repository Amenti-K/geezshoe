import { supabase } from "@/lib/supabaseClient";

const LOGIN_PATH = "/AdminGeezS/Login";

function redirectToLogin(): void {
  if (typeof window !== "undefined" && window.location.pathname !== LOGIN_PATH) {
    window.location.assign(LOGIN_PATH);
  }
}

/**
 * fetch() wrapper for /api/admin/* calls.
 * Adds the current Supabase access token. getSession() refreshes the token if it is about to expire.
 * If the server answers 401 (invalid or expired session), the local session is cleared and the user
 * is sent to the login page.
 */
export async function adminFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const token = session?.access_token;
  if (!token) {
    redirectToLogin();
    throw new Error("Your session has expired. Please log in again.");
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(input, { ...init, headers, cache: "no-store" });

  if (res.status === 401) {
    // scope "local" signs out this browser only, not the user's other devices
    await supabase.auth.signOut({ scope: "local" });
    redirectToLogin();
  }

  return res;
}
