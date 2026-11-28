import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";
import { signToken } from "@/lib/jwt";
import { authCookie } from "@/lib/session";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");

  await connectDB();
  const user = await User.findOne({ email });
  const ok = user && (await bcrypt.compare(password, user.passwordHash));
  if (!user || !ok) return NextResponse.json({ error: "Wrong email or password." }, { status: 401 });

  const res = NextResponse.json({ ok: true });
  res.cookies.set(authCookie(signToken({ id: String(user._id), nickname: user.nickname })));
  return res;
}
