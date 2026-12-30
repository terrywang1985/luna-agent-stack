import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { SecretBox, decodeSecretKey, tokenHash } from "./crypto.js";

test("Brain Portal SecretBox encrypts scoped provider grants", () => {
  const key = randomBytes(32);
  const box = new SecretBox(key);
  const sealed = box.seal("luna1.scoped-token", "user-1\nopenrouter");
  assert.ok(!sealed.includes("scoped-token"));
  assert.equal(box.open(sealed, "user-1\nopenrouter"), "luna1.scoped-token");
  assert.throws(() => box.open(sealed, "user-2\nopenrouter"));
});

test("decodeSecretKey and tokenHash are deterministic", () => {
  const raw = randomBytes(32);
  assert.deepEqual(decodeSecretKey(raw.toString("base64url")), raw);
  assert.equal(tokenHash("abc"), tokenHash("abc"));
  assert.notEqual(tokenHash("abc"), tokenHash("abcd"));
});
