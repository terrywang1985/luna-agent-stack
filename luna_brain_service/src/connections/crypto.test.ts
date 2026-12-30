import assert from "node:assert/strict";
import test from "node:test";
import { ConnectionSecretBox, decodeConnectionKey } from "./crypto.js";

test("ConnectionSecretBox encrypts and authenticates connection secrets", () => {
  const keyText = Buffer.alloc(32, 7).toString("base64url");
  const box = new ConnectionSecretBox(decodeConnectionKey(keyText));
  const sealed = box.seal("conn-1", "mcp", {
    accessToken: "super-secret-token",
    refreshToken: "refresh-secret",
  });

  assert.ok(!sealed.includes("super-secret-token"));
  assert.ok(!sealed.includes("refresh-secret"));
  assert.deepEqual(box.open("conn-1", "mcp", sealed), {
    accessToken: "super-secret-token",
    refreshToken: "refresh-secret",
  });
  assert.throws(() => box.open("conn-2", "mcp", sealed));
  assert.throws(() => box.open("conn-1", "provider", sealed));
});

test("connection key must be exactly 32 bytes", () => {
  assert.throws(() => decodeConnectionKey(Buffer.alloc(16).toString("base64url")), /32 bytes/);
});
