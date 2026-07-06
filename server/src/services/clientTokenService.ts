import crypto from "node:crypto";
import { constantTimeEqual } from "../utils/security.js";

type ClientTokenRecord = {
  expiresAt: number;
};

const tokenLifetimeMs = 10 * 60 * 1000;

export class ClientTokenService {
  private readonly tokens = new Map<string, ClientTokenRecord>();

  createToken(): string {
    this.deleteExpiredTokens();

    const token = crypto.randomBytes(32).toString("base64url");
    this.tokens.set(token, { expiresAt: Date.now() + tokenLifetimeMs });
    return token;
  }

  consumeToken(token: string): boolean {
    this.deleteExpiredTokens();

    for (const storedToken of this.tokens.keys()) {
      if (constantTimeEqual(storedToken, token)) {
        this.tokens.delete(storedToken);
        return true;
      }
    }

    return false;
  }

  private deleteExpiredTokens(): void {
    const now = Date.now();

    for (const [token, record] of this.tokens.entries()) {
      if (record.expiresAt <= now) {
        this.tokens.delete(token);
      }
    }
  }
}
