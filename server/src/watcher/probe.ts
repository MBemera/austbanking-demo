import crypto from "node:crypto";
import { SecretProviderRegistry } from "./secrets.js";

export type ProbeResult = { ok: true } | { ok: false; reason: string };

export class KeyProbe {
  constructor(private readonly secrets: SecretProviderRegistry, private readonly mode: "resolution-only" | "aes-256-gcm") {}

  async probe(keyRef: string): Promise<ProbeResult> {
    try {
      const secret = await this.secrets.resolve(keyRef);
      if (!secret) return { ok: false, reason: "secret resolved to an empty value" };
      if (this.mode === "resolution-only") return { ok: true };
      const key = Buffer.from(secret, "base64");
      if (key.length !== 32) return { ok: false, reason: "key is not a 32-byte base64 AES-256 key" };
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update("watcher-probe", "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      return plaintext === "watcher-probe" ? { ok: true } : { ok: false, reason: "round-trip encryption probe failed" };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
}
