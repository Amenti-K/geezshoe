import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req, { mainOnly: true });
    if (!auth.ok) return auth.response;
    const supabase = auth.supabase;

    const { data, error } = await supabase
      .from("Admin")
      .select("id, name, email, role")
      .eq("role", "normal")
      .order("name", { ascending: true });

    if (error) {
      console.error("Admin list DB error:", error);
      return NextResponse.json(
        { error: "Failed to fetch admins" },
        { status: 500 }
      );
    }

    return NextResponse.json({ admins: data || [] });
  } catch (err) {
    console.error("Admin list error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
