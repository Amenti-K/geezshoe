import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";

export async function PUT(req: Request) {
  try {
    const auth = await requireAdmin(req, { mainOnly: true });
    if (!auth.ok) return auth.response;
    const supabase = auth.supabase;

    let body: { id?: string; newPassword?: string };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 }
      );
    }
    const { id, newPassword } = body;

    if (!id || typeof id !== "string" || !newPassword) {
      return NextResponse.json(
        { error: "Missing required fields: id, newPassword" },
        { status: 400 }
      );
    }

    if (typeof newPassword !== "string" || newPassword.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters" },
        { status: 400 }
      );
    }

    // Only normal admins can be reset through this endpoint
    const { data: target, error: targetError } = await supabase
      .from("Admin")
      .select("id, role")
      .eq("id", id)
      .maybeSingle();

    if (targetError || !target || target.role !== "normal") {
      return NextResponse.json(
        { error: "Admin not found or cannot be modified" },
        { status: 404 }
      );
    }

    const { error } = await supabase.auth.admin.updateUserById(id, {
      password: newPassword,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Admin reset-password error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
