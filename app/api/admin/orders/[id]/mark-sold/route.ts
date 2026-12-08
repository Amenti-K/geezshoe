import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";

type RouteContext = { params: Promise<{ id: string }> };

interface OrderForSale {
  id: number;
  customer_name: string | null;
  customer_email: string | null;
  customer_Phone: string | null;
  product_ids: string[] | null;
  product_names: string[] | null;
  quantities: number[] | null;
}

function failure(message: string, status = 400, partial = false) {
  return NextResponse.json({ error: message, partial }, { status });
}

export async function POST(req: Request, context: RouteContext) {
  let writesStarted = false;
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;

    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return failure("Invalid order ID", 400);
    }

    const supabase = auth.supabase;
    const { data: rawOrder, error: orderError } = await supabase
      .from("order")
      .select("id, customer_name, customer_email, customer_Phone, product_ids, product_names, quantities")
      .eq("id", id)
      .maybeSingle();

    if (orderError) {
      console.error("Mark-sold order lookup failed:", orderError.message);
      return failure("Failed to load order", 500);
    }
    if (!rawOrder) return failure("Order not found", 404);

    const order = rawOrder as OrderForSale;
    if (!Array.isArray(order.product_ids) || order.product_ids.length === 0) {
      return failure("Order has no products");
    }
    if (!Array.isArray(order.quantities) || order.quantities.length !== order.product_ids.length) {
      return failure("Order data mismatch: quantities and product_ids arrays do not match");
    }
    if (!Array.isArray(order.product_names) || order.product_names.length !== order.product_ids.length) {
      return failure("Order data mismatch: product_names and product_ids arrays do not match");
    }

    const phone = order.customer_Phone?.trim();
    if (!phone) {
      return failure("Customer phone is missing; the order was not processed.");
    }

    const soldByProduct = new Map<number, { quantity: number; name: string }>();
    for (let index = 0; index < order.product_ids.length; index++) {
      const productId = Number(order.product_ids[index]);
      const quantity = Number(order.quantities[index]);
      const name = order.product_names[index];
      if (!Number.isSafeInteger(productId) || productId <= 0) {
        return failure(`Invalid product ID: ${order.product_ids[index]}`);
      }
      if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        return failure(`Invalid quantity for product ${productId}`);
      }
      if (typeof name !== "string" || !name.trim()) {
        return failure(`Invalid product name for product ${productId}`);
      }

      const existing = soldByProduct.get(productId);
      const combinedQuantity = (existing?.quantity ?? 0) + quantity;
      if (!Number.isSafeInteger(combinedQuantity)) {
        return failure(`Invalid total quantity for product ${productId}`);
      }
      soldByProduct.set(productId, {
        quantity: combinedQuantity,
        name: existing?.name ?? name,
      });
    }

    const stockUpdates: Array<{
      productId: number;
      newItemNumber: number;
      isActive: boolean;
    }> = [];
    for (const [productId, sold] of soldByProduct) {
      const { data: product, error } = await supabase
        .from("products")
        .select("item_number, is_active")
        .eq("id", productId)
        .single();
      if (error || !product) {
        console.error("Mark-sold stock lookup failed:", error?.message);
        return failure(`Failed to fetch product ${productId}`, 500);
      }

      const currentStock = Number(product.item_number);
      if (!Number.isSafeInteger(currentStock) || currentStock < sold.quantity) {
        return failure(
          `Insufficient stock for product ${productId}. Available: ${Number.isFinite(currentStock) ? currentStock : 0}, Required: ${sold.quantity}`
        );
      }
      const newItemNumber = currentStock - sold.quantity;
      stockUpdates.push({
        productId,
        newItemNumber,
        isActive: newItemNumber > 0 && product.is_active !== false,
      });
    }

    for (const update of stockUpdates) {
      writesStarted = true;
      const { data: updatedProduct, error } = await supabase
        .from("products")
        .update({
          item_number: update.newItemNumber,
          is_active: update.isActive,
        })
        .eq("id", update.productId)
        .select("id")
        .maybeSingle();
      if (error || !updatedProduct) {
        console.error("Mark-sold stock update failed:", error?.message ?? "Product was not updated");
        return failure(
          `Stock update failed for product ${update.productId}. The order was retained. Verify prior stock writes before retrying.`,
          500,
          writesStarted
        );
      }
    }

    for (const [productId, sold] of soldByProduct) {
      const { data: existingSale, error: saleReadError } = await supabase
        .from("sales")
        .select("quantity_sold")
        .eq("product_id", productId)
        .maybeSingle();
      if (saleReadError) {
        console.error("Mark-sold sales lookup failed:", saleReadError.message);
        return failure(
          "Stock was updated, but sales lookup failed. The order was retained; reconcile before retrying.",
          500,
          true
        );
      }

      const currentQuantitySold = Number(existingSale?.quantity_sold ?? 0);
      const { error: saleWriteError } = await supabase
        .from("sales")
        .upsert(
          {
            product_id: productId,
            product_name: sold.name,
            quantity_sold: currentQuantitySold + sold.quantity,
          },
          { onConflict: "product_id" }
        );
      if (saleWriteError) {
        console.error("Mark-sold sales update failed:", saleWriteError.message);
        return failure(
          "Stock was updated, but sales could not be updated. The order was retained; reconcile before retrying.",
          500,
          true
        );
      }
    }

    const totalItemsPurchased = order.quantities.reduce(
      (sum, quantity) => sum + Number(quantity),
      0
    );
    if (!Number.isSafeInteger(totalItemsPurchased) || totalItemsPurchased <= 0) {
      return failure(
        "Stock and sales were updated, but the total quantity is invalid. The order was retained; reconcile before retrying.",
        500,
        true
      );
    }

    const { data: existingCustomer, error: customerReadError } = await supabase
      .from("customers")
      .select("total_items_purchased")
      .eq("phone", phone)
      .maybeSingle();
    if (customerReadError) {
      console.error("Mark-sold customer lookup failed:", customerReadError.message);
      return failure(
        "Stock and sales were updated, but customer lookup failed. The order was retained; reconcile before retrying.",
        500,
        true
      );
    }

    const currentTotalItems = Number(existingCustomer?.total_items_purchased ?? 0);
    const { error: customerWriteError } = await supabase
      .from("customers")
      .upsert(
        {
          name: order.customer_name?.trim() || "Unknown",
          email: order.customer_email?.trim() || null,
          phone,
          total_items_purchased: currentTotalItems + totalItemsPurchased,
        },
        { onConflict: "phone" }
      );
    if (customerWriteError) {
      console.error("Mark-sold customer update failed:", customerWriteError.message);
      return failure(
        "Stock and sales were updated, but the customer record could not be updated. The order was retained; reconcile before retrying.",
        500,
        true
      );
    }

    const { data: deleted, error: deleteError } = await supabase
      .from("order")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (deleteError || !deleted) {
      console.error("Mark-sold final order delete failed:", deleteError?.message);
      return failure(
        "Stock, sales and customer updates may have completed, but the order could not be removed. Verify records before retrying.",
        500,
        true
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Mark-sold API error:", error);
    return NextResponse.json(
      { error: "Internal server error", partial: writesStarted },
      { status: 500 }
    );
  }
}
