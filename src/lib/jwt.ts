import jwt from "jsonwebtoken";

export interface TokenUser {
  id: string;
  nickname: string;
}

const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error("JWT_SECRET is not set");
  return s;
};

export const signToken = (u: TokenUser, expiresInSec = 60 * 60 * 24 * 7) =>
  jwt.sign(u, secret(), { expiresIn: expiresInSec });

export function verifyToken(token: string): TokenUser | null {
  try {
    const p = jwt.verify(token, secret()) as TokenUser;
    return p?.id ? { id: p.id, nickname: p.nickname } : null;
  } catch {
    return null;
  }
}
