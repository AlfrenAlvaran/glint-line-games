import { cookies } from "next/headers";
import { connectDB } from "./db";
import { User } from "@/models/User";
import { verifyToken } from "./jwt";

export async function getSessionUser() {
  const token = cookies().get("token")?.value;
  const t = token ? verifyToken(token) : null;
  if (!t) return null;
  await connectDB();
  const u = await User.findById(t.id).lean();
  if (!u) return null;
  return {
    id: String(u._id),
    email: u.email,
    nickname: u.nickname,
    best: u.best ?? 0,
    kills: u.kills ?? 0,
  };
}

export const authCookie = (token: string) => ({
  name: "token",
  value: token,
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  maxAge: 60 * 60 * 24 * 7,
  path: "/",
});
