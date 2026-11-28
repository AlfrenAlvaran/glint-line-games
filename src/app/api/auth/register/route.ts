import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";
import { signToken } from "@/lib/jwt";
import { authCookie } from "@/lib/session";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const nickname = String(body.nickname ?? "").trim().slice(0, 12);

  if (!EMAIL.test(email)) return NextResponse.json({ error: "Enter a valid email." }, { status: 400 });
  if (password.length < 8) return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
  if (!nickname) return NextResponse.json({ error: "Pick a nickname." }, { status: 400 });

  await connectDB();
  if (await User.exists({ email })) return NextResponse.json({ error: "Email already registered." }, { status: 409 });

  const user = await User.create({ email, nickname, passwordHash: await bcrypt.hash(password, 12) });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(authCookie(signToken({ id: String(user._id), nickname: user.nickname })));
  return res;
}
