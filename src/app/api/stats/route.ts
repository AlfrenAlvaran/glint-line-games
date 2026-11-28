import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";
import { getSessionUser } from "@/lib/session";

// Leaderboard (top 10 by best score)
export async function GET() {
  await connectDB();
  const top = await User.find({}, { nickname: 1, best: 1, kills: 1, _id: 0 })
    .sort({ best: -1 })
    .limit(10)
    .lean();
  return NextResponse.json(top);
}

// Report progress: { best, kills } where kills is the number of NEW kills
export async function POST(req: Request) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const best = Math.max(0, Math.min(1_000_000, Math.round(Number(body.best) || 0)));
  const kills = Math.max(0, Math.min(50, Math.round(Number(body.kills) || 0)));

  const updated = await User.findByIdAndUpdate(
    u.id,
    { $max: { best }, $inc: { kills } },
    { new: true }
  ).lean();
  return NextResponse.json({ best: updated?.best ?? 0, kills: updated?.kills ?? 0 });
}
