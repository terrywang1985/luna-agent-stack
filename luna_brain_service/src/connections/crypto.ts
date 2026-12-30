import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

interface Envelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

function b64url(value: Buffer): string {
  return value.toString("base64url");
}

function fromB64url(value: string): Buffer {
  return Buffer.from(value, "base64url");
}

export function decodeConnectionKey(encoded: string): Buffer {
  let key: Buffer;
  try {
    key = Buffer.from(encoded.trim(), "base64url");
  } catch {
    throw new Error("BRAIN_CONNECTION_KEY must be base64url-encoded");
  }
  if (key.length !== 32) {
    throw new Error("BRAIN_CONNECTION_KEY must decode to exactly 32 bytes");
  }
  return key;
}

/** AES-256-GCM envelope. Connection id/kind are authenticated as AAD. */
export class ConnectionSecretBox {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error("ConnectionSecretBox requires a 32-byte key");
  }

  seal(connectionId: string, kind: string, value: unknown): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(`${connectionId}\n${kind}`, "utf8"));
    const data = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ]);
    const envelope: Envelope = {
      v: 1,
      iv: b64url(iv),
      tag: b64url(cipher.getAuthTag()),
      data: b64url(data),
    };
    return JSON.stringify(envelope);
  }

  open<T>(connectionId: string, kind: string, encoded: string): T {
    const envelope = JSON.parse(encoded) as Envelope;
    if (envelope.v !== 1) throw new Error("Unsupported connection secret envelope version");
    const decipher = createDecipheriv("aes-256-gcm", this.key, fromB64url(envelope.iv));
    decipher.setAAD(Buffer.from(`${connectionId}\n${kind}`, "utf8"));
    decipher.setAuthTag(fromB64url(envelope.tag));
    const plain = Buffer.concat([
      decipher.update(fromB64url(envelope.data)),
      decipher.final(),
    ]);
    return JSON.parse(plain.toString("utf8")) as T;
  }
}
