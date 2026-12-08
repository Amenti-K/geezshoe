import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";

type RouteContext = { params: Promise<{ id: string }> };

function parseId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function GET(req: Request, context: RouteContext) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;

    const { id: rawId } = await context.params;
    const id = parseId(rawId);
    if (id === null) {
      return NextResponse.json({ error: "Invalid order ID" }, { status: 400 });
    }

    const { data, error } = await auth.supabase
      .from("order")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      console.error("Admin order lookup failed:", error.message);
      return NextResponse.json({ error: "Failed to fetch order" }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Order not found" }, { status: 404 });

    return NextResponse.json(
      { order: data },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Admin order lookup error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;

    const { id: rawId } = await context.params;
    const id = parseId(rawId);
    if (id === null) {
      return NextResponse.json({ error: "Invalid order ID" }, { status: 400 });
    }

    const { data, error } = await auth.supabase
      .from("order")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("Admin order delete failed:", error.message);
      return NextResponse.json({ error: "Failed to delete order" }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Order not found" }, { status: 404 });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Admin order delete error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
