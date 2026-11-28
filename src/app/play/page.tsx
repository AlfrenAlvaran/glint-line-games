import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import Game from "@/components/Game";

export const dynamic = "force-dynamic";

export default async function Play() {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  return <Game user={{ nickname: u.nickname, email: u.email, best: u.best, kills: u.kills }} />;
}
