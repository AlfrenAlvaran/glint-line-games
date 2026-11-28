import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";

export async function GET() {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  return NextResponse.json(u);
}
