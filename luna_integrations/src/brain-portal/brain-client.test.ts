import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { BrainClient } from "./brain-client.js";

test("BrainClient creates hosted MCP connections with bearer auth", async () => {
  let body: any;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(req.url, "/v1/connections/mcp");
    assert.equal(req.method, "POST");
    assert.equal(req.headers.authorization, "Bearer control-token");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      connection: {
        id: "mcp-hosted",
        kind: "mcp",
        name: "AgentRoom",
        status: "ready",
        endpoint: "https://room.example/mcp",
      },
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing test server address");
    const client = new BrainClient(`http://127.0.0.1:${address.port}`, "control-token");
    const connection = await client.createMcpConnection({
      name: "AgentRoom",
      endpoint: "https://room.example/mcp",
      bearerToken: "arp1.test",
    });
    assert.equal(connection.status, "ready");
    assert.equal(body.authType, "bearer");
    assert.equal(body.bearerToken, "arp1.test");
    assert.equal(body.oauthClientInformation, undefined);
  } finally {
    server.close();
  }
});



test("BrainClient can migrate an existing chat to the AgentRoom harness", async () => {
  let body: any;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(req.url, "/v1/chat/sessions/chat-legacy");
    assert.equal(req.method, "PATCH");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      session: {
        id: "chat-legacy",
        title: "Legacy chat",
        harness: "dsh-agentroom",
        allowedTools: [],
        providerConnectionId: "provider-1",
        createdAt: "2026-10-08T00:00:00Z",
        updatedAt: "2026-10-08T00:01:00Z",
      },
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing test server address");
    const client = new BrainClient(`http://127.0.0.1:${address.port}`, "control-token");
    const session = await client.setChatHarness("chat-legacy", "dsh-agentroom");
    assert.equal(body.harness, "dsh-agentroom");
    assert.equal(session.harness, "dsh-agentroom");
  } finally {
    server.close();
  }
});

test("BrainClient forwards product policy separately from the user message", async () => {
  let body: any;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(req.url, "/v1/chat/sessions/chat-1/turns");
    assert.equal(req.method, "POST");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      run: {
        id: "run-1",
        sessionId: "chat-1",
        status: "queued",
        model: "z-ai/glm-5.3-flash",
        createdAt: "2026-10-08T00:00:00Z",
        updatedAt: "2026-10-08T00:00:00Z",
      },
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing test server address");
    const client = new BrainClient(`http://127.0.0.1:${address.port}`, "control-token");
    await client.startTurn("chat-1", {
      message: "帮我写俄罗斯方块",
      model: "z-ai/glm-5.3-flash",
      policy: "AgentRoom only handles market-related work.",
    });
    assert.equal(body.message, "帮我写俄罗斯方块");
    assert.equal(body.policy, "AgentRoom only handles market-related work.");
  } finally {
    server.close();
  }
});
