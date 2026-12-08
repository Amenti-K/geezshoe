import { NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabaseServer";
import { getClientIp, isLimited, rateLimit, recordHit } from "@/lib/rateLimitMemory";

const MAX_BODY_CHARS = 20000;
const MAX_ITEMS = 20;
const MAX_QTY = 15;
const PRICE_TOLERANCE = 0.01;

// Deliberately generous: real customers behind a shared mobile-carrier IP must not be blocked.
const ATTEMPT_LIMIT = 60; // any request, per IP
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const PLACED_IP_LIMIT = 15; // COMPLETED orders per IP per hour
const PLACED_PHONE_LIMIT = 5; // COMPLETED orders per phone number per hour
const PLACED_WINDOW_MS = 60 * 60 * 1000;
const MIN_PHONE_DIGITS = 7;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t.length <= max ? t : null;
}

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function tooMany(retryAfterSec: number) {
  return NextResponse.json(
    { error: "Too many orders from this connection. Please wait a few minutes and try again." },
    { status: 429, headers: { "Retry-After": String(Math.max(retryAfterSec, 1)) } }
  );
}

interface ProductRow {
  id: number | string;
  Name: string;
  real_price: number | string;
  fake_price: number | string | null;
  discount: boolean | null;
  discount_price: number | string | null;
  item_number: number | string | null;
  is_active: boolean | null;
  sizes_available: unknown;
}

function basePrice(p: ProductRow): number {
  return p.discount && p.discount_price != null ? Number(p.discount_price) : Number(p.real_price);
}

function originalPrice(p: ProductRow, base: number): number {
  if (p.discount && p.discount_price != null) return Number(p.real_price);
  if (p.fake_price != null && Number(p.fake_price) > Number(p.real_price)) return Number(p.fake_price);
  return base;
}

export async function POST(req: Request) {
  try {
    // 1. Soft limits (best effort, per server instance). See lib/rateLimitMemory.ts.
    const ip = getClientIp(req);
    if (ip) {
      const attempt = rateLimit(`attempt:${ip}`, ATTEMPT_LIMIT, ATTEMPT_WINDOW_MS);
      if (!attempt.ok) return tooMany(attempt.retryAfterSec);

      const placedIp = isLimited(`placed:ip:${ip}`, PLACED_IP_LIMIT);
      if (placedIp.limited) return tooMany(placedIp.retryAfterSec);
    }

    // 2. Read and size-check the body
    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_CHARS * 4) {
      return bad("Request is too large", 413);
    }
    const raw = await req.text();
    if (raw.length > MAX_BODY_CHARS) return bad("Request is too large", 413);

    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return bad("Invalid request");
      body = parsed as Record<string, unknown>;
    } catch {
      return bad("Invalid request");
    }

    // 3. Validate customer fields (same rules as the checkout form)
    const name = text(body.name, 100);
    if (!name) return bad("Customer name is required");

    const phone = text(body.phone, 30);
    if (
      !phone ||
      !/^\+?[\d\s\-()]{5,}$/.test(phone) ||
      phone.replace(/\D/g, "").length < MIN_PHONE_DIGITS
    ) {
      return bad("Invalid phone number format");
    }
    // Last 9 digits, so "+251911223344" and "0911223344" count as the same customer
    const phoneKey = phone.replace(/\D/g, "").slice(-9);
    const placedPhone = isLimited(`placed:phone:${phoneKey}`, PLACED_PHONE_LIMIT);
    if (placedPhone.limited) return tooMany(placedPhone.retryAfterSec);

    const deliveryLocation = text(body.delivery_location, 300);
    if (!deliveryLocation) return bad("Delivery location is required");

    let description = "";
    if (body.description != null && body.description !== "") {
      const d = text(body.description, 1000);
      if (d === null) return bad("Order notes are too long");
      description = d;
    }

    let email: string | null = null;
    if (body.email != null && body.email !== "") {
      const e = text(body.email, 254);
      if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return bad("Invalid email format");
      email = e.toLowerCase();
    }

    let coupon: string | null = null;
    if (body.coupon_code != null && body.coupon_code !== "") {
      const c = text(body.coupon_code, 50);
      if (c === null) return bad("Invalid coupon code");
      coupon = c || null;
    }

    if (typeof body.isInAddis !== "boolean") return bad("Invalid delivery option");
    const isInAddis = body.isInAddis;

    // 4. Validate cart items (shape only; prices and stock are checked against the database below)
    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > MAX_ITEMS) {
      return bad("Your cart is empty or invalid");
    }

    const items: { id: number; qty: number; price: number; size: string | null }[] = [];
    for (const entry of body.items as unknown[]) {
      if (!entry || typeof entry !== "object") return bad("Your cart contains an invalid item");
      const it = entry as Record<string, unknown>;

      const id = Number(it.id);
      const qty = Number(it.qty);
      const price = Number(it.price);
      if (
        !Number.isSafeInteger(id) || id <= 0 ||
        !Number.isInteger(qty) || qty < 1 || qty > MAX_QTY ||
        !Number.isFinite(price) || price < 0
      ) {
        return bad("Your cart contains an invalid item");
      }

      let size: string | null = null;
      if (it.size !== undefined && it.size !== null && it.size !== "") {
        const s = String(it.size).trim();
        if (!s || s.length > 10) return bad("Your cart contains an invalid size");
        size = s;
      }

      items.push({ id, qty, price, size });
    }

    // 5. Load trusted product data (server-side, service role)
    const supabase = createSupabaseAdmin();
    const ids = [...new Set(items.map((i) => i.id))];

    const { data: products, error: productsError } = await supabase
      .from("products")
      .select("id, Name, real_price, fake_price, discount, discount_price, item_number, is_active, sizes_available")
      .in("id", ids);

    if (productsError) {
      console.error("Order: product lookup failed:", productsError.message);
      return bad("Could not place your order. Please try again.", 500);
    }

    const byId = new Map<number, ProductRow>();
    for (const p of (products ?? []) as ProductRow[]) byId.set(Number(p.id), p);

    // Products that no longer exist: tell the browser exactly which ones so it can fix the cart
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: "Some products in your cart are no longer available.",
          code: "PRODUCT_UNAVAILABLE",
          unavailable: missing.map(String),
        },
        { status: 409 }
      );
    }

    // 6. Validate stock/size/price per line using database values
    const stockUsed = new Map<number, number>();
    const corrections: { id: string; size: string | null; price: number; original_price: number }[] = [];
    const lines: { id: number; name: string; size: string | null; qty: number; unit: number }[] = [];

    for (const it of items) {
      const p = byId.get(it.id);
      if (!p) {
        return bad("A product in your cart is no longer available. Please remove it and try again.", 409);
      }

      const stock = Number(p.item_number) || 0;
      if (p.is_active !== true) {
        return NextResponse.json(
          {
            error: `${p.Name} is no longer available.`,
            code: "PRODUCT_UNAVAILABLE",
            unavailable: [String(it.id)],
          },
          { status: 409 }
        );
      }

      const sizes = Array.isArray(p.sizes_available) ? (p.sizes_available as unknown[]).map(String) : [];
      if (sizes.length > 0 && (!it.size || !sizes.includes(it.size))) {
        return bad(`${p.Name}: the selected size is not available.`, 409);
      }

      const used = (stockUsed.get(it.id) ?? 0) + it.qty;
      if (used > stock) {
        return bad(`Not enough stock for ${p.Name}. Available: ${Math.max(stock, 0)}.`, 409);
      }
      stockUsed.set(it.id, used);

      const base = basePrice(p);
      if (!Number.isFinite(base) || base < 0) {
        console.error("Order: invalid price in database for product", it.id);
        return bad("Could not place your order. Please try again.", 500);
      }

      const unit = round2(base);

      if (Math.abs(unit - it.price) > PRICE_TOLERANCE) {
        corrections.push({
          id: String(it.id),
          size: it.size,
          price: unit,
          original_price: originalPrice(p, base),
        });
      }

      lines.push({ id: it.id, name: p.Name, size: it.size, qty: it.qty, unit });
    }

    if (corrections.length > 0) {
      return NextResponse.json(
        {
          error: "Some prices have changed. Your cart was updated. Please review the new total and place your order again.",
          code: "PRICE_CHANGED",
          corrections,
        },
        { status: 409 }
      );
    }

    // 7. Insert with trusted values
    const { error: insertError } = await supabase.from("order").insert({
      customer_name: name,
      customer_email: email,
      customer_Phone: phone,
      order_description: description,
      order_date: new Date().toISOString(),
      product_ids: lines.map((l) => String(l.id)),
      product_names: lines.map((l) => l.name),
      product_sizes: lines.map((l) => l.size ?? "N/A"),
      quantities: lines.map((l) => l.qty),
      unit_prices: lines.map((l) => l.unit),
      total_prices: lines.map((l) => round2(l.unit * l.qty)),
      order_status: "pending",
      orderplace: isInAddis,
      coupon_code: coupon,
      delivery_location: deliveryLocation,
      is_preorder: false,
    });

    if (insertError) {
      console.error("Order insert failed:", insertError.message);
      return bad("Could not place your order. Please try again.", 500);
    }

    // 8. Count only COMPLETED orders toward the "placed" limits
    if (ip) recordHit(`placed:ip:${ip}`, PLACED_WINDOW_MS);
    recordHit(`placed:phone:${phoneKey}`, PLACED_WINDOW_MS);

    return NextResponse.json({ success: true }, { status: 201 });
  } catch (err) {
    console.error("Order endpoint error:", err);
    return bad("Could not place your order. Please try again.", 500);
  }
}
