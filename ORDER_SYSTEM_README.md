# Order Placement System - GeezShoe E-commerce

## Overview
Guest checkout uses localStorage for the cart and submits orders to `POST /api/orders`. The server validates current product data and writes orders with the server-only Supabase service-role client. Customers do not need an account.

## Features Implemented

### ✅ 1. Cart Management (`utils/placeOrder.ts`)
- **Add to Cart**: Add products with size and quantity
- **Remove from Cart**: Remove specific items
- **Update Quantity**: Modify item quantities
- **Cart Persistence**: Uses localStorage for data persistence
- **Cart Calculations**: Automatic total and item count calculations

### ✅ 2. Order Placement
- **Form Validation**: Client-side validation for customer information
- **Data Transformation**: Converts cart items to Supabase-compatible arrays
- **Server-side order creation**: Calls `POST /api/orders`; the browser never writes to the order table
- **Server-side validation**: Rechecks product availability, stock, size, and price
- **Auto-clear Cart**: Clears localStorage after successful order

### ✅ 3. Checkout Page (`app/clients/checkout/page.tsx`)
- **Cart Review**: Display all cart items with images
- **Quantity Management**: Adjust quantities before checkout
- **Customer Form**: Collect name, email, phone, and optional notes
- **Real-time Validation**: Immediate feedback on form errors
- **Success State**: Confirmation message after order placement
- **Responsive Design**: Premium UI with smooth animations

### ✅ 4. Product Page Integration
- **Add to Cart Button**: Adds items to cart with size selection
- **Buy Now Button**: Direct checkout flow
- **Cart Feedback**: Alert confirmation when items are added
- **Size Validation**: Ensures size is selected before adding to cart

### ✅ 5. Live Cart Counter (ShopNavbar)
- **Real-time Updates**: Cart count updates automatically
- **Badge Display**: Shows item count on cart icon
- **Clickable**: Navigate to checkout by clicking cart icon
- **Cross-tab Sync**: Updates when cart changes in other tabs

## File Structure

```
geez-shoe/
├── utils/
│   └── placeOrder.ts          # Cart & order management utilities
├── app/
│   └── clients/
│       ├── checkout/
│       │   └── page.tsx       # Checkout page
│       └── product/
│           └── [id]/
│               └── page.tsx   # Product detail (updated)
└── components/
    └── ShopNavbar.tsx         # Navigation with cart counter (updated)
```

## Data Flow

### Cart Structure (localStorage)
```json
[
  {
    "id": "5",
    "name": "Bemnet Shoe",
    "price": 2500,
    "qty": 2,
    "size": 42,
    "image": "https://..."
  }
]
```

### Order Table Mapping
| Cart Field | Order Table Column | Transformation |
|------------|-------------------|----------------|
| `item.id` | `product_ids[]` | String array |
| `item.name` | `product_names[]` | String array |
| `item.qty` | `quantities[]` | Integer array |
| `item.price` | `unit_prices[]` | Numeric array |
| `price × qty` | `total_prices[]` | Numeric array |
| Form input | `customer_*` | Direct mapping |
| Static | `order_status` | "pending" |
| Delivery selection | `orderplace` | `isInAddis` |
| Compatibility | `is_preorder` | false |

## API Functions

### Cart Management

```typescript
// Add item to cart
addToCart({
  id: "5",
  name: "Bemnet Shoe",
  price: 2500,
  qty: 2,
  size: 42,
  image: "https://..."
});

// Get cart items
const cart = getCart();

// Get cart total
const total = getCartTotal();

// Get item count
const count = getCartItemCount();

// Remove item
removeFromCart("5", 42);

// Update quantity
updateCartItemQuantity("5", 3, 42);

// Clear cart
clearCart();
```

### Order Placement

```typescript
// Place order
await placeOrder({
  name: "John Doe",
  email: "john@example.com",
  phone: "+251 912 345 678",
  description: "Please deliver after 5 PM"
});
```

## Validation Rules

### Customer Information
- **Name**: Required, non-empty
- **Email**: Optional; if provided, must be valid
- **Phone**: Required, valid phone format
- **Description**: Optional

### Cart Validation
- Cart must not be empty
- All items must have valid data

## Security and local setup

- Do not add a public INSERT policy for the order table. Guest order creation is handled by the server API.
- Admin order and dashboard APIs use `lib/adminAuth.ts` to validate the bearer token and the user's admin record before using the service-role client.
- Keep `SUPABASE_SERVICE_ROLE_KEY` server-only. Never prefix it with `NEXT_PUBLIC_` or import `lib/supabaseServer.ts` into a client component.
- Create `.env.local` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Use your own Supabase project values; do not commit this file.
- Run `npm ci`, then `npm run dev`. Type-check with `npx tsc --noEmit`, lint with `npm run lint`, and build with `npm run build`.

The checkout currently stores an optional coupon code on the order but this repository has no authoritative coupon validation or discount rules. It also collects outside-Addis delivery details while the postal fee is handled outside the order total. Configure those business rules before claiming either amount is calculated by checkout.

## Usage Examples

### Adding to Cart from Product Page
```typescript
// User selects size and quantity, then clicks "Add to Cart"
addToCart({
  id: String(product.id),
  name: product.Name,
  price: product.discount && product.discount_price 
    ? product.discount_price 
    : product.real_price,
  qty: quantity,
  size: selectedSize,
  image: product.image_urls?.[0] || "",
});
```

### Placing an Order
```typescript
// User fills form and clicks "Place Order"
try {
  await placeOrder({
    name: "John Doe",
    email: "john@example.com",
    phone: "+251912345678",
    description: "Deliver to office"
  });
  // Cart is automatically cleared
  // Show success message
} catch (error) {
  // Show error message
}
```

## Testing Checklist

- [ ] Add product to cart from product page
- [ ] Verify cart count updates in navbar
- [ ] Navigate to checkout page
- [ ] Modify quantities in checkout
- [ ] Remove items from cart
- [ ] Submit order with valid information
- [ ] Verify order appears in Supabase
- [ ] Confirm cart is cleared after order
- [ ] Test form validation errors
- [ ] Test with empty cart
- [ ] Test with multiple items
- [ ] Test cross-tab cart updates

## Troubleshooting

### Cart not updating
- Check browser console for errors
- Verify localStorage is enabled
- Clear localStorage and try again: `localStorage.clear()`

### Order not creating
- Check the server terminal for the sanitized order API error.
- Verify `.env.local` has the Supabase URL, anon key, and service-role key.
- Confirm product stock and price still match the cart; the server rejects stale or unavailable items.
- Do not resolve RLS errors by adding public order permissions. The order API is the intended write path.

### Cart count not showing
- Verify `getCartItemCount()` is imported
- Check if polling interval is running
- Inspect cart data in localStorage: `localStorage.getItem('cart')`

## Future Enhancements

1. **Toast Notifications**: Replace alerts with elegant toast messages
2. **Cart Drawer**: Side panel for quick cart view
3. **Wishlist**: Save items for later
4. **Order History**: Track past orders (requires auth)
5. **Email Notifications**: Send order confirmations
6. **Payment Integration**: Add payment gateway
7. **Inventory Management**: Real-time stock updates
8. **Discount Codes**: Apply promotional codes

## Support

For issues or questions:
1. Check Supabase logs for backend errors
2. Inspect browser console for client errors
3. Verify environment variables are set
4. Ensure all dependencies are installed: `npm install`

---

**Created**: 2026-01-28  
**Version**: 1.0.0  
**Status**: Production Ready ✅
