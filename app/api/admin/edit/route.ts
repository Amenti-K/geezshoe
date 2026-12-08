import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function PUT(req: Request) {
  try {
    const auth = await requireAdmin(req, { mainOnly: true });
    if (!auth.ok) return auth.response;
    const supabase = auth.supabase;

    let body: { id?: string; name?: string; email?: string };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    const { id, name, email } = body;

    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Missing required field: id" }, { status: 400 });
    }

    const updates: { name?: string; email?: string } = {};
    if (typeof name === "string") updates.name = name.trim();
    if (typeof email === "string") updates.email = email.trim();

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
    }
    if (updates.name !== undefined && (!updates.name || updates.name.length > 100)) {
      return NextResponse.json(
        { error: "Name is required and must be 100 characters or fewer" },
        { status: 400 }
      );
    }
    if (updates.email !== undefined && (updates.email.length > 254 || !EMAIL_RE.test(updates.email))) {
      return NextResponse.json({ error: "Invalid email format" }, { status: 400 });
    }

    // 1. Read the CURRENT values before changing anything (these are the rollback values).
    const { data: current, error: currentError } = await supabase
      .from("Admin")
      .select("id, name, email, role")
      .eq("id", id)
      .maybeSingle();

    if (currentError) {
      console.error("Admin edit lookup failed:", currentError.message);
      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
    if (!current || current.role !== "normal") {
      return NextResponse.json({ error: "Admin not found or cannot be edited" }, { status: 404 });
    }

    const { data: authUserData } = await supabase.auth.admin.getUserById(id);
    const previousAuthEmail = authUserData?.user?.email ?? current.email;

    const emailChanged =
      updates.email !== undefined &&
      updates.email.toLowerCase() !== String(previousAuthEmail).toLowerCase();

    // 2. Change the login email first.
    if (emailChanged) {
      const { error: updateAuthError } = await supabase.auth.admin.updateUserById(id, {
        email: updates.email,
      });
      if (updateAuthError) {
        return NextResponse.json(
          { error: "Failed to update auth email: " + updateAuthError.message },
          { status: 400 }
        );
      }
    }

    // 3. Then the Admin row. If this fails, restore the login email.
    const { data, error } = await supabase
      .from("Admin")
      .update(updates)
      .eq("id", id)
      .eq("role", "normal")
      .select()
      .maybeSingle();

    if (error || !data) {
      if (emailChanged) {
        const { error: rollbackError } = await supabase.auth.admin.updateUserById(id, {
          email: previousAuthEmail,
        });
        if (rollbackError) {
          console.error("Admin edit: ROLLBACK FAILED, auth email and Admin row differ for", id, rollbackError.message);
        }
      }
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ error: "Admin not found or cannot be edited" }, { status: 404 });
    }

    return NextResponse.json({ success: true, admin: data });
  } catch (err) {
    console.error("Admin edit error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
