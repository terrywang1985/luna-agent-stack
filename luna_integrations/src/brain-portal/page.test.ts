import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { brainPortalPage, renderBrainPortalPage } from "./page.js";

test("Brain Portal embedded browser script parses after HTML templating", () => {
  const start = brainPortalPage.indexOf("<script>");
  const end = brainPortalPage.lastIndexOf("</script>");
  assert.ok(start >= 0 && end > start, "embedded browser script is missing");
  const script = brainPortalPage.slice(start + "<script>".length, end);
  assert.doesNotThrow(() => new vm.Script(script, { filename: "brain-ui-browser.js" }));
  assert.match(script, /聊天记录会从 '\+product\.name\+'/);
});

test("Brain Portal renders one shared UI core as an embedded product shell", () => {
  const page = renderBrainPortalPage({
    id: "agentroom",
    name: "AgentRoom AI",
    agentLabel: "AgentRoom AI",
    uiMode: "embedded",
    mcpLabel: "AgentRoom",
    returnUrl: "/?open_ai=1",
    authLaunchUrl: "https://workspace.example.test/app/agentroom-ai",
    providerSettingsUrl: "/settings/providers",
    providerQuickUrl: "/settings/providers/quick",
    harness: "dsh",
    features: { goals: false, files: false },
    allowedTools: ["agentroom_status", "agentroom_set_goal", "agentroom_find_matches"],
    welcomeTitle: "让 AI 替你寻找",
    welcomeText: "告诉 AI 你想找什么。",
    suggestions: ["帮我找一台二手 Mac Mini", "帮我看看有没有合适的合作机会"],
  });

  assert.match(page, /<body class="brain-embedded product-agentroom">/);
  assert.match(page, /body\.product-agentroom\.brain-embedded/);
  assert.match(page, /<title>AgentRoom AI<\/title>/);
  assert.match(page, /window\.__BRAIN_PRODUCT__=/);
  assert.match(page, /"id":"agentroom"/);
  assert.match(page, /"features":\{"goals":false,"files":false\}/);
  assert.match(page, /mcp_relaunch_required/);
  assert.match(page, /product\.id==='agentroom'/);
  assert.match(page, /product\.authLaunchUrl/);
  assert.match(page, /body\.brain-embedded \.sidebar/);
  assert.match(page, /让 AI 替你寻找/);
  assert.match(page, /帮我找一台二手 Mac Mini/);
});

test("Brain Portal chat history never grows horizontally for long titles", () => {
  assert.match(brainPortalPage, /\.history\{[^}]*overflow-x:hidden[^}]*\}/);
  assert.match(brainPortalPage, /\.chat-row\{[^}]*min-width:0[^}]*width:100%[^}]*max-width:100%[^}]*\}/);
  assert.match(brainPortalPage, /\.chat-link\{[^}]*width:0[^}]*white-space:nowrap[^}]*overflow:hidden[^}]*text-overflow:ellipsis[^}]*\}/);
});

test("Brain Portal exposes collapsible observable Agent work instead of one opaque thinking label", () => {
  assert.match(brainPortalPage, /className='run-activity running'/);
  assert.match(brainPortalPage, /className='activity-phase active'/);
  assert.match(brainPortalPage, /模型正在推理/);
  assert.match(brainPortalPage, /最近活动/);
  assert.match(brainPortalPage, /理解需求/);
  assert.match(brainPortalPage, /等待模型响应/);
  assert.match(brainPortalPage, /生成操作/);
  assert.match(brainPortalPage, /验证结果/);
  assert.match(brainPortalPage, /操作参数已生成/);
  assert.match(brainPortalPage, /className='phase-result'/);
  assert.match(brainPortalPage, /运行测试 \/ 构建/);
  assert.doesNotMatch(brainPortalPage, /id='thinking'/);
});
