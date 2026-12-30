import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function tokenHash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function decodeSecretKey(value: string): Buffer {
  const text = value.trim();
  let key: Buffer;
  try {
    key = Buffer.from(text, "base64url");
  } catch {
    throw new Error("INTEGRATIONS_SECRET_KEY must be base64url encoded");
  }
  if (key.length !== 32) {
    throw new Error("INTEGRATIONS_SECRET_KEY must decode to exactly 32 bytes");
  }
  return key;
}

export class SecretBox {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error("SecretBox requires a 32-byte key");
  }

  seal(value: string, aad: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const ciphertext = Buffer.concat([
      cipher.update(value, "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
  }

  open(envelope: string, aad: string): string {
    const [version, ivText, tagText, ciphertextText] = envelope.split(".");
    if (version !== "v1" || !ivText || !tagText || ciphertextText === undefined) {
      throw new Error("invalid encrypted integration secret");
    }
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      Buffer.from(ivText, "base64url"),
    );
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextText, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  }
}
