import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
export async function POST(req: Request) {
  try {
    const auth = await requireAdmin(req, { mainOnly: true });
    if (!auth.ok) return auth.response;
    const supabase = auth.supabase;

    let body: { name?: string; email?: string; password?: string };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 }
      );
    }
    const { name, email, password } = body;

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !name.trim() ||
      !email.trim() ||
      !password
    ) {
      return NextResponse.json(
        { error: "Missing required fields: name, email, password" },
        { status: 400 }
      );
    }

    if (name.trim().length > 100 || email.trim().length > 254) {
      return NextResponse.json({ error: "Name or email is too long" }, { status: 400 });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return NextResponse.json({ error: "Invalid email format" }, { status: 400 });
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters" },
        { status: 400 }
      );
    }

    const { data: newUser, error: createError } = await supabase.auth.admin.createUser({
      email: email.trim(),
      password,
      email_confirm: true,
      user_metadata: { full_name: name.trim(), role: "normal" },
    });

    if (createError) {
      return NextResponse.json({ error: createError.message }, { status: 400 });
    }

    if (!newUser.user) {
      return NextResponse.json({ error: "Failed to create user" }, { status: 500 });
    }

    const { error: insertError } = await supabase.from("Admin").insert({
      id: newUser.user.id,
      name: name.trim(),
      email: email.trim(),
      role: "normal",
    });

    if (insertError) {
      await supabase.auth.admin.deleteUser(newUser.user.id);
      return NextResponse.json(
        { error: insertError.message || "Failed to add admin record" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      admin: {
        id: newUser.user.id,
        name: name.trim(),
        email: email.trim(),
        role: "normal",
      },
    });
  } catch (err) {
    console.error("Admin create error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
