import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";

export async function GET(req: Request) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;

    const [ordersResult, pendingOrdersResult, productsResult, outOfStockResult] = await Promise.all([
      auth.supabase.from("order").select("id", { count: "exact", head: true }),
      auth.supabase
        .from("order")
        .select("id", { count: "exact", head: true })
        .eq("order_status", "pending"),
      auth.supabase.from("products").select("id", { count: "exact", head: true }),
      auth.supabase
        .from("products")
        .select("id", { count: "exact", head: true })
        .lte("item_number", 0),
    ]);

    if (
      ordersResult.error ||
      pendingOrdersResult.error ||
      productsResult.error ||
      outOfStockResult.error
    ) {
      console.error("Admin dashboard query failed:", {
        orders: ordersResult.error?.message,
        pendingOrders: pendingOrdersResult.error?.message,
        products: productsResult.error?.message,
        outOfStock: outOfStockResult.error?.message,
      });
      return NextResponse.json({ error: "Failed to fetch dashboard data" }, { status: 500 });
    }

    const totalOrders = ordersResult.count ?? 0;

    return NextResponse.json(
      {
        stats: {
          totalOrders,
          pendingOrders: pendingOrdersResult.count ?? 0,
          totalProducts: productsResult.count ?? 0,
          outOfStockItems: outOfStockResult.count ?? 0,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Admin dashboard error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
