import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { signToken } from "@/lib/jwt";

export const dynamic = "force-dynamic";

// Gives the signed-in browser a short-lived token for the realtime server, plus that
// server's URL. (The login cookie is httpOnly and wouldn't be sent to a different host.)
export async function GET() {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const token = signToken({ id: u.id, nickname: u.nickname }, 60 * 60);
  const url = (process.env.REALTIME_URL || "").trim().replace(/\/$/, "") || null;
  return NextResponse.json({ token, url });
}
