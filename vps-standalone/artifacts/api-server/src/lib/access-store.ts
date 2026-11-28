import { and, eq, gt, lt } from "drizzle-orm";
import { db, daydeskSessions, daydeskApiTokens, daydeskAccessConfig } from "@workspace/db";

export interface StoredSession {
  idHash: string;
  generation: string;
  expiresAt: Date;
}

export interface AccessStore {
  getPreviewTokenHash(): Promise<string | null>;
  claimPreviewTokenHash(hash: string): Promise<boolean>;
  findSession(idHash: string): Promise<StoredSession | null>;
  createSession(session: StoredSession): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
  pruneSessions(): Promise<void>;
  findApiToken(hash: string): Promise<{ id: string; scopes: string } | null>;
  touchApiToken(id: string): Promise<void>;
}

export const accessStore: AccessStore = {
  async getPreviewTokenHash() {
    const [row] = await db.select({ tokenHash: daydeskAccessConfig.tokenHash })
      .from(daydeskAccessConfig).where(eq(daydeskAccessConfig.id, "owner"));
    return row?.tokenHash ?? null;
  },
  async claimPreviewTokenHash(hash) {
    if (process.env.NODE_ENV === "production" || (!process.env.REPL_ID && process.env.STAGELEFT_PREVIEW_SETUP !== "true")) {
      return false;
    }
    const [row] = await db.insert(daydeskAccessConfig)
      .values({ id: "owner", tokenHash: hash })
      .onConflictDoNothing({ target: daydeskAccessConfig.id })
      .returning({ id: daydeskAccessConfig.id });
    return Boolean(row);
  },
  async findSession(idHash) {
    const [row] = await db.select().from(daydeskSessions)
      .where(and(eq(daydeskSessions.idHash, idHash), gt(daydeskSessions.expiresAt, new Date())));
    return row ?? null;
  },
  async createSession(session) { await db.insert(daydeskSessions).values(session); },
  async deleteSession(idHash) { await db.delete(daydeskSessions).where(eq(daydeskSessions.idHash, idHash)); },
  async pruneSessions() { await db.delete(daydeskSessions).where(lt(daydeskSessions.expiresAt, new Date())); },
  async findApiToken(hash) {
    const [row] = await db.select({ id: daydeskApiTokens.id, scopes: daydeskApiTokens.scopes })
      .from(daydeskApiTokens).where(eq(daydeskApiTokens.token_hash, hash));
    return row ?? null;
  },
  async touchApiToken(id) {
    await db.update(daydeskApiTokens).set({ last_used_at: new Date().toISOString() })
      .where(eq(daydeskApiTokens.id, id));
  },
};
