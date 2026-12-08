import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "@/lib/supabaseServer";

export type AdminRole = "main" | "normal";

export type AdminAuthResult =
  | { ok: true; userId: string; role: AdminRole; supabase: SupabaseClient }
  | { ok: false; response: NextResponse };

function deny(status: number, error: string): { ok: false; response: NextResponse } {
  return { ok: false, response: NextResponse.json({ error }, { status }) };
}

/**
 * Verifies the caller from the Authorization: Bearer <access_token> header.
 * The user id comes from Supabase Auth (getUser), never from the request body or URL.
 * Authorization comes from the "Admin" table, never from user_metadata.
 * Call this inside a try/catch (createSupabaseAdmin throws if env vars are missing).
 */
export async function requireAdmin(
  req: Request,
  options: { mainOnly?: boolean } = {}
): Promise<AdminAuthResult> {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "");
  if (!match) {
    return deny(401, "Authentication required");
  }

  const supabase = createSupabaseAdmin();

  const { data: userData, error: userError } = await supabase.auth.getUser(match[1]);
  if (userError || !userData?.user) {
    return deny(401, "Your session is invalid or has expired. Please log in again.");
  }

  const userId = userData.user.id;

  const { data: adminRow, error: adminError } = await supabase
    .from("Admin")
    .select("role")
    .eq("id", userId)
    .maybeSingle();

  if (adminError) {
    console.error("Admin lookup failed:", adminError.message);
    return deny(500, "Authorization check failed");
  }

  if (!adminRow || (adminRow.role !== "main" && adminRow.role !== "normal")) {
    return deny(403, "You do not have permission to perform this action.");
  }

  if (options.mainOnly && adminRow.role !== "main") {
    return deny(403, "Only main admins can perform this action.");
  }

  return { ok: true, userId, role: adminRow.role as AdminRole, supabase };
}