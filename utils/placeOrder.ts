"use client";

export interface CartItem {
    id: string;
    name: string;
    price: number;
    qty: number;
    size?: number;
    image?: string;
    original_price?: number;
}

export interface OrderFormData {
    name: string;
    email: string;
    phone: string;
    description?: string;
    isInAddis: boolean;
    coupon_code?: string;
    delivery_location: string;
}

/**
 * Places an order by reading cart from localStorage,
 * submitting it to the server API, and clearing the cart only after success.
 * 
 * @param formData - Customer information
 * @returns Promise that resolves on success or throws on error
 */
export async function placeOrder(formData: OrderFormData): Promise<void> {
    // 1. Read cart from localStorage
    const cartRaw = localStorage.getItem("cart");

    if (!cartRaw) {
        throw new Error("Cart is empty");
    }

    let cart: CartItem[];
    try {
        const parsed = JSON.parse(cartRaw);
        cart = Array.isArray(parsed) ? parsed : parsed.cart || [];
    } catch {
        throw new Error("Invalid cart data");
    }

    if (!cart.length) {
        throw new Error("Cart is empty");
    }

    // 2. Validate form data
    if (!formData.name?.trim()) {
        throw new Error("Customer name is required");
    }
    if (!formData.phone?.trim()) {
        throw new Error("Customer phone is required");
    }
    if (!formData.delivery_location?.trim()) {
        throw new Error("Delivery location is required");
    }

    // Removed email validation to make it optional
    if (formData.email?.trim()) {
        // Validate email format
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(formData.email)) {
            throw new Error("Invalid email format");
        }
    }

    // Sanitize email if provided
    const sanitizedEmail = formData.email?.trim().toLowerCase() || null;

    // 3. Send the order to the server. Prices, product names, sizes and stock are re-checked there.
    let res: Response;
    try {
        res = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                name: formData.name.trim(),
                email: sanitizedEmail,
                phone: formData.phone.trim(),
                description: formData.description?.trim() || "",
                isInAddis: formData.isInAddis,
                coupon_code: formData.coupon_code?.trim() || null,
                delivery_location: formData.delivery_location.trim(),
                items: cart.map((item) => ({
                    id: String(item.id),
                    size: item.size ?? null,
                    qty: item.qty,
                    price: item.price,
                })),
            }),
        });
    } catch {
        throw new Error("Network error. Please check your connection and try again.");
    }

    interface OrderApiResponse {
        error?: string;
        code?: string;
        corrections?: { id: string; size: string | null; price: number; original_price: number }[];
        unavailable?: string[];
    }

    let data: OrderApiResponse = {};
    try {
        data = await res.json();
    } catch {
        // non-JSON response; fall through to the generic message below
    }

    if (!res.ok) {
        // Prices changed since the item was added: refresh the cart so the customer sees the new total
        if (res.status === 409 && data.code === "PRICE_CHANGED" && Array.isArray(data.corrections)) {
            const corrections = data.corrections;
            const fixed = cart.map((item) => {
                const c = corrections.find(
                    (x) => x.id === String(item.id) && (x.size ?? "") === String(item.size ?? "")
                );
                return c ? { ...item, price: c.price, original_price: c.original_price } : item;
            });
            localStorage.setItem("cart", JSON.stringify(fixed));
            window.dispatchEvent(new Event("cartUpdated"));
        }
        // Products deleted since they were added: retain the cart and explain what needs review.
        if (res.status === 409 && data.code === "PRODUCT_UNAVAILABLE" && Array.isArray(data.unavailable)) {
            const gone = new Set(data.unavailable.map(String));
            const removed = cart.filter((item) => gone.has(String(item.id)));
            const names = Array.from(new Set(removed.map((item) => item.name))).join(", ");
            throw new Error(
                names
                    ? `${names} is no longer available. Your cart was kept; remove the unavailable item and try again.`
                    : "Some products are no longer available. Your cart was kept; review it and try again."
            );
        }

        throw new Error(data.error || "Failed to place order. Please try again.");
    }

    // 4. Clear cart after successful order
    localStorage.removeItem("cart");
    window.dispatchEvent(new Event("cartUpdated"));
}

/**
 * Gets the current cart from localStorage
 */
export function getCart(): CartItem[] {
    const cartRaw = localStorage.getItem("cart");
    if (!cartRaw) return [];

    try {
        const parsed = JSON.parse(cartRaw);
        return Array.isArray(parsed) ? parsed : parsed.cart || [];
    } catch {
        return [];
    }
}

/**
 * Adds an item to the cart in localStorage
 */
export function addToCart(item: CartItem): void {
    const cart = getCart();

    // Check if item already exists (same id and size)
    const existingIndex = cart.findIndex(
        (cartItem) => cartItem.id === item.id && cartItem.size === item.size
    );

    if (existingIndex !== -1) {
        // Update quantity if item exists
        cart[existingIndex].qty += item.qty;
    } else {
        // Add new item
        cart.push(item);
    }

    localStorage.setItem("cart", JSON.stringify(cart));
    // Dispatch custom event for same-tab updates
    window.dispatchEvent(new Event("cartUpdated"));
}

/**
 * Removes an item from the cart
 */
export function removeFromCart(id: string, size?: number): void {
    const cart = getCart();
    const filtered = cart.filter(
        (item) => !(item.id === id && item.size === size)
    );
    localStorage.setItem("cart", JSON.stringify(filtered));
    // Dispatch custom event for same-tab updates
    window.dispatchEvent(new Event("cartUpdated"));
}

/**
 * Updates the quantity of a cart item
 */
export function updateCartItemQuantity(id: string, qty: number, size?: number): void {
    const cart = getCart();
    const item = cart.find((item) => item.id === id && item.size === size);

    if (item) {
        item.qty = Math.max(1, qty);
        localStorage.setItem("cart", JSON.stringify(cart));
        // Dispatch custom event for same-tab updates
        window.dispatchEvent(new Event("cartUpdated"));
    }
}

/**
 * Clears the entire cart
 */
export function clearCart(): void {
    localStorage.removeItem("cart");
    // Dispatch custom event for same-tab updates
    window.dispatchEvent(new Event("cartUpdated"));
}

/**
 * Calculates the total price of all items in cart
 */
export function getCartTotal(): number {
    const cart = getCart();
    return cart.reduce((total, item) => total + item.price * item.qty, 0);
}

/**
 * Gets the total number of items in cart
 */
export function getCartItemCount(): number {
    const cart = getCart();
    return cart.reduce((count, item) => count + item.qty, 0);
}
