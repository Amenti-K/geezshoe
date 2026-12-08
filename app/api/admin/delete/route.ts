import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAdmin(req, { mainOnly: true });
    if (!auth.ok) return auth.response;
    const supabase = auth.supabase;

    const trimmedId = req.nextUrl.searchParams.get("id")?.trim() ?? "";
    if (!trimmedId) {
      return NextResponse.json({ error: "Missing required query param: id" }, { status: 400 });
    }

    const { data: target, error: targetError } = await supabase
      .from("Admin")
      .select("id, role")
      .eq("id", trimmedId)
      .maybeSingle();

    if (targetError) {
      console.error("Admin delete lookup failed:", targetError.message);
      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
    if (!target || target.role !== "normal") {
      return NextResponse.json({ error: "Admin not found or cannot be deleted" }, { status: 404 });
    }

    // 1. Remove the login FIRST. If this fails, nothing has changed and the admin is intact.
    const { error: deleteAuthError } = await supabase.auth.admin.deleteUser(trimmedId);
    const authAlreadyGone =
      !!deleteAuthError &&
      (deleteAuthError.status === 404 || deleteAuthError.code === "user_not_found");

    if (deleteAuthError && !authAlreadyGone) {
      console.error("Admin delete: auth user delete failed:", deleteAuthError.message);
      return NextResponse.json(
        { error: "Could not remove the admin's login. Nothing was changed. Please try again." },
        { status: 500 }
      );
    }

    // 2. Remove the Admin row. If a cascade already removed it, this deletes 0 rows and is harmless.
    const { error: deleteAdminError } = await supabase.from("Admin").delete().eq("id", trimmedId);
    if (deleteAdminError) {
      // The login is already gone, so this person can no longer sign in. Log it and report success.
      console.error("Admin delete: login removed but Admin row cleanup failed:", deleteAdminError.message);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Admin delete error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
