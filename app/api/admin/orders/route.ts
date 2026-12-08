import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";

export async function GET(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;

    const { data, error } = await auth.supabase
      .from("order")
      .select("*")
      .order("order_date", { ascending: false });

    if (error) {
      console.error("Admin order list failed:", error.message);
      return NextResponse.json({ error: "Failed to fetch orders" }, { status: 500 });
    }

    return NextResponse.json(
      { orders: data ?? [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Admin order list error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
