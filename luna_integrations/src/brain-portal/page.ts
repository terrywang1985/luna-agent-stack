import type { BrainPortalProductProfile } from "./types.js";

export const brainPortalPage = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Luna Brain</title>
<style>
:root{font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#17191f;background:#fff;--border:#e7e7ea;--muted:#777b85;--soft:#f6f6f7;--accent:#5b67f1;--sidebar:260px;--files:320px}*{box-sizing:border-box}body{margin:0;height:100vh;overflow:hidden;background:#fff}button,input,textarea,select{font:inherit}.app{height:100vh;display:grid;grid-template-columns:var(--sidebar) minmax(0,1fr) var(--files);transition:grid-template-columns .18s ease}.app.files-hidden{--files:0px}.app.files-hidden .file-panel{display:none}.sidebar{border-right:1px solid var(--border);background:#f9f9f9;display:flex;flex-direction:column;min-width:0;overflow:hidden}.side-head{padding:12px 12px 8px;display:flex;align-items:center;gap:10px}.mark{width:32px;height:32px;border-radius:10px;background:#17191f;color:#fff;display:grid;place-items:center;font-weight:900}.brand{font-weight:800;letter-spacing:-.02em}.side-icon{margin-left:auto;width:34px;height:34px;border:0;border-radius:9px;background:transparent;color:#5f636b;cursor:pointer;font-size:18px}.side-icon:hover{background:#ececed;color:#17191f}.side-actions{padding:4px 8px 6px}.new-chat{width:100%;height:40px;border:0;border-radius:9px;background:transparent;cursor:pointer;display:flex;align-items:center;gap:10px;padding:0 10px;color:#24272d;font-weight:600;text-align:left}.new-chat:hover{background:#ececed}.new-chat .compose-icon{font-size:17px;width:20px;text-align:center}.chat-search-wrap{padding:0 8px 6px;display:none}.chat-search-wrap.open{display:block}.chat-search{width:100%;height:36px;border:1px solid #dedee2;border-radius:9px;background:#fff;padding:0 10px;outline:0;font-size:13px}.chat-search:focus{border-color:#bfc2c9}.history{padding:4px 8px 10px;overflow-y:auto;overflow-x:hidden;display:block;min-width:0;width:100%}.history-title{padding:10px 10px 5px;color:#9a9da5;font-size:11px;font-weight:700;letter-spacing:.02em}.chat-row{position:relative;display:flex;align-items:center;border-radius:9px;min-width:0;width:100%;max-width:100%;margin:2px 0}.chat-row:hover,.chat-row.active{background:#ececed}.chat-link{min-width:0;width:0;max-width:100%;flex:1 1 0;border:0;background:transparent;text-align:left;padding:9px 34px 9px 10px;border-radius:9px;color:#3f434b;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px}.chat-row.active .chat-link{font-weight:550;color:#17191f}.chat-more{position:absolute;right:4px;width:28px;height:28px;border:0;border-radius:7px;background:transparent;color:#70757f;cursor:pointer;display:none;place-items:center;font-weight:800}.chat-row:hover .chat-more,.chat-row.active .chat-more,.chat-more.open{display:grid}.chat-more:hover{background:#dddde0;color:#222}.chat-menu{position:fixed;z-index:20;width:150px;padding:6px;border:1px solid #e2e2e5;border-radius:12px;background:#fff;box-shadow:0 10px 30px rgba(0,0,0,.13);display:none}.chat-menu.open{display:grid}.chat-menu button{border:0;background:transparent;text-align:left;padding:9px 10px;border-radius:8px;cursor:pointer;color:#333;font-size:13px}.chat-menu button:hover{background:#f1f1f2}.chat-menu .danger{color:#d33a3a}.chat-menu .danger:hover{background:#fff0f0}.history-empty{padding:12px 10px;color:#9a9da5;font-size:12px}.side-foot{margin-top:auto;padding:10px 12px 13px;border-top:1px solid var(--border);font-size:12px;color:var(--muted)}.side-foot a{display:block;color:inherit;text-decoration:none;padding:7px 8px;border-radius:8px}.side-foot a:hover{background:#ececed;color:#222}.main{min-width:0;height:100vh;display:flex;flex-direction:column;position:relative}.topbar{height:60px;display:flex;align-items:center;padding:0 18px;border-bottom:1px solid rgba(231,231,234,.75);gap:10px}.mobile-menu{display:none}.model-controls{display:flex;gap:7px;align-items:center}.select{height:38px;border:1px solid var(--border);border-radius:10px;background:#f8f8f8;padding:0 10px;color:#333;max-width:280px}.workspace-state{margin-left:auto;font-size:12px;color:#747985;display:flex;align-items:center;gap:6px}.state-dot{width:7px;height:7px;border-radius:50%;background:#c3c5ca}.state-dot.ready{background:#28a56a}.back{margin-left:8px;text-decoration:none;color:#5f6470;font-size:13px;padding:8px 10px;border-radius:8px}.back:hover{background:#f4f4f5}.content{flex:1;min-height:0;overflow:auto;position:relative}.welcome{min-height:100%;display:grid;place-items:center;padding:34px 20px 150px}.welcome-inner{width:min(720px,100%);text-align:center}.spark{font-size:38px;line-height:1}.welcome h1{font-family:Georgia,"Times New Roman",serif;font-size:42px;font-weight:500;letter-spacing:-.04em;margin:12px 0 8px}.welcome p{color:var(--muted);margin:0 auto;line-height:1.65;max-width:570px}.suggestions{display:flex;justify-content:center;flex-wrap:wrap;gap:8px;margin-top:24px}.suggestion{border:1px solid var(--border);background:#fff;border-radius:12px;padding:9px 13px;color:#555a64;cursor:pointer}.messages{width:min(800px,calc(100% - 32px));margin:0 auto;padding:30px 0 170px;display:grid;gap:28px}.message{line-height:1.72;font-size:15px;white-space:pre-wrap;overflow-wrap:anywhere}.message.user{justify-self:end;max-width:78%;background:#f1f1f2;border-radius:18px;padding:10px 15px}.message.assistant{width:100%;color:#252830}.message.assistant .who{font-size:12px;color:#8a8e98;font-weight:700;margin-bottom:8px}.message.assistant .markdown-body{white-space:normal;line-height:1.72}.markdown-body h1,.markdown-body h2,.markdown-body h3,.markdown-body h4{color:#1f232b;line-height:1.3;letter-spacing:-.015em;margin:1.35em 0 .55em}.markdown-body h1{font-size:25px}.markdown-body h2{font-size:21px}.markdown-body h3{font-size:17px}.markdown-body h4{font-size:15px}.markdown-body p{margin:.55em 0}.markdown-body ul,.markdown-body ol{margin:.55em 0 .8em;padding-left:1.55em}.markdown-body li{margin:.26em 0}.markdown-body strong{font-weight:750;color:#20242c}.markdown-body code{font:12px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;background:#f2f2f4;border:1px solid #e7e7e9;border-radius:5px;padding:1px 5px}.markdown-body pre{margin:.9em 0;padding:13px 14px;border:1px solid #e4e5e8;border-radius:10px;background:#f7f7f8;overflow:auto;white-space:pre;line-height:1.55}.markdown-body pre code{padding:0;border:0;background:transparent}.markdown-body blockquote{margin:.75em 0;padding:3px 0 3px 13px;border-left:3px solid #d8d9de;color:#666c77}.markdown-body hr{border:0;border-top:1px solid #e4e5e8;margin:1.25em 0}.markdown-body a{color:#4f5bd5;text-decoration:none}.markdown-body a:hover{text-decoration:underline}.message.error{color:#ad3f3f}.thinking{display:flex;align-items:center;gap:8px;color:#787d88}.pulse{width:7px;height:7px;border-radius:50%;background:#7d82ef;animation:pulse 1s infinite alternate}@keyframes pulse{to{opacity:.25;transform:scale(.75)}}.run-activity{width:100%;margin:-8px 0 2px;color:#626773}.activity-head{display:flex;align-items:center;gap:8px;min-height:30px;font-size:13px;font-weight:650;color:#50555f}.activity-orb{width:7px;height:7px;border-radius:50%;background:#a7abb4;flex:0 0 auto}.run-activity.running .activity-orb{background:#727af0;animation:pulse 1s infinite alternate}.run-activity.completed .activity-orb{background:#29a36a}.run-activity.failed .activity-orb{background:#d15a5a}.run-activity.cancelled .activity-orb{background:#a2a5ad}.activity-meta{font-size:11px;font-weight:500;color:#9a9ea7}.activity-phases{display:grid;gap:2px;margin:2px 0 8px 14px}.activity-phase{min-width:0}.activity-phase summary{list-style:none;display:flex;align-items:center;gap:7px;min-height:28px;cursor:pointer;color:#777c86;font-size:12px;user-select:none;width:max-content;max-width:100%}.activity-phase summary::-webkit-details-marker{display:none}.activity-phase summary::after{content:'›';font-size:16px;line-height:1;color:#a3a7af;transform:translateY(-1px);transition:transform .12s ease}.activity-phase[open] summary::after{transform:rotate(90deg)}.activity-phase.active summary{color:#454b57;font-weight:650}.activity-phase.done summary{color:#717680}.activity-phase.error summary{color:#b14a4a}.phase-dot{width:5px;height:5px;border-radius:50%;background:#c4c7ce;flex:0 0 auto}.activity-phase.active .phase-dot{background:#7a82ef;animation:pulse 1s infinite alternate}.activity-phase.done .phase-dot{background:#29a36a}.activity-phase.error .phase-dot{background:#d15a5a}.phase-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:360px}.phase-result{min-width:0;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;font-weight:500;color:#9ca0a8}.activity-phase.error .phase-result{color:#bd5a5a}.phase-meta{font-size:10px;font-weight:500;color:#a2a6ae;white-space:nowrap}.phase-body{margin:0 0 7px 12px;padding:6px 9px;border-left:2px solid #ececf0;color:#8a8f99;font-size:11px;line-height:1.55;white-space:pre-wrap}.tool-activity-list{display:grid;gap:4px;white-space:normal}.tool-activity-row{padding:2px 0;color:#777d88;overflow-wrap:anywhere}.activity-empty{font-size:11px;color:#9da1aa;margin-left:12px}.composer-wrap{position:absolute;left:0;right:0;bottom:0;padding:18px 18px 22px;background:linear-gradient(180deg,rgba(255,255,255,0),#fff 24%,#fff)}.composer{width:min(800px,100%);margin:0 auto;border:1px solid #d9dade;border-radius:22px;background:#fff;box-shadow:0 8px 32px rgba(0,0,0,.07);padding:12px 12px 10px}.composer textarea{width:100%;min-height:54px;max-height:180px;resize:none;border:0;outline:0;padding:5px 7px;font-size:16px;line-height:1.45}.composer-actions{display:flex;align-items:center;gap:8px}.hint{font-size:11px;color:#a0a3aa;margin-left:5px}.send{margin-left:auto;width:38px;height:38px;border:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;font-weight:900;background:#17191f;color:#fff;transition:border-radius .14s ease,background .14s ease,color .14s ease}.send.stop-mode{border-radius:10px;background:#ececef;color:#393c44;font-size:12px}.send:disabled{opacity:.35;cursor:not-allowed}.setup{position:absolute;inset:0;background:rgba(255,255,255,.96);z-index:4;display:none;place-items:center;padding:24px}.setup-card{width:min(560px,100%);border:1px solid var(--border);border-radius:22px;padding:28px;background:#fff;box-shadow:0 20px 70px rgba(0,0,0,.08)}.setup-card h2{font-size:27px;letter-spacing:-.03em;margin:8px 0}.setup-card p{color:var(--muted);line-height:1.65}.setup-actions{display:flex;gap:10px;margin-top:20px}.primary{border:0;background:#17191f;color:#fff;border-radius:11px;padding:11px 16px;font-weight:750;cursor:pointer;text-decoration:none}.secondary{border:1px solid var(--border);background:#fff;color:#444;border-radius:11px;padding:10px 15px;cursor:pointer;text-decoration:none}.small-status{margin-top:14px;font-size:12px;color:#888}.files-toggle{height:36px;border:1px solid var(--border);border-radius:9px;background:#fff;color:#555b66;padding:0 11px;cursor:pointer}.files-toggle:hover{background:#f5f5f6}.file-panel{border-left:1px solid var(--border);background:#fafafa;min-width:0;height:100vh;display:flex;flex-direction:column;overflow:hidden}.file-head{height:60px;display:flex;align-items:center;gap:8px;padding:0 13px;border-bottom:1px solid var(--border)}.file-head strong{font-size:13px}.file-head .mini{font-size:10px;color:#969aa3}.file-head-actions{margin-left:auto;display:flex;gap:6px}.file-head-actions button{height:31px;border:1px solid var(--border);border-radius:8px;background:#fff;cursor:pointer;color:#555b66}.file-head-actions button:disabled{opacity:.4;cursor:not-allowed}.file-head-actions .upload-btn,.file-head-actions .archive-btn{padding:0 9px;width:auto}.file-head-actions .refresh-btn{width:31px}.file-panel.dragging{outline:2px dashed #7c83ef;outline-offset:-6px;background:#f6f7ff}.file-drop-note{display:none;position:absolute;inset:48px 10px 10px;z-index:6;border:2px dashed #8e94ef;border-radius:14px;background:rgba(247,248,255,.96);place-items:center;text-align:center;color:#6268c8;font-size:13px;font-weight:750;pointer-events:none}.file-panel.dragging .file-drop-note{display:grid}.file-path{padding:10px 12px;border-bottom:1px solid #ececef;display:flex;align-items:center;gap:3px;overflow:auto;white-space:nowrap}.crumb{border:0;background:transparent;color:#696f7b;font-size:11px;padding:3px 2px;cursor:pointer}.crumb:hover{color:#17191f;text-decoration:underline}.crumb-sep{color:#b2b5bc;font-size:10px}.file-list{flex:1;min-height:0;overflow:auto;padding:8px}.file-item{width:100%;border:0;background:transparent;display:flex;align-items:center;gap:8px;padding:8px 8px;border-radius:8px;text-align:left;color:#484d57;cursor:pointer;font-size:12px}.file-item:hover{background:#ececef}.file-select{width:14px;height:14px;flex:0 0 auto;accent-color:#17191f}.file-icon{width:20px;text-align:center;font-size:14px}.file-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}.file-download{margin-left:auto;width:27px;height:27px;border:0;border-radius:7px;background:transparent;color:#7c828d;cursor:pointer;display:grid;place-items:center}.file-download:hover{background:#fff;color:#252932}.preview-download{margin-left:auto;border:1px solid var(--border);border-radius:8px;background:#fff;color:#555b66;padding:6px 9px;text-decoration:none;font-size:11px}.preview-download:hover{background:#f2f2f4}.file-empty{padding:18px 10px;color:#9a9ea7;font-size:11px;text-align:center}.file-preview{position:absolute;inset:60px 0 0 0;background:#fafafa;z-index:2;display:none;flex-direction:column}.file-preview.open{display:flex}.file-preview-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--border)}.file-preview-head button{border:0;background:transparent;cursor:pointer;color:#606671;font-size:12px}.file-preview-name{font-size:11px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.file-preview pre{margin:0;padding:14px;overflow:auto;white-space:pre-wrap;word-break:break-word;font:11px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;color:#39404b}.file-panel-inner{position:relative;display:flex;flex-direction:column;flex:1;min-height:0}.run-meta{font-size:11px;color:#858a95}.toast{position:fixed;right:20px;bottom:20px;background:#222;color:#fff;padding:10px 13px;border-radius:10px;font-size:12px;opacity:0;pointer-events:none;transition:.2s;z-index:9}.toast.show{opacity:1}@media(max-width:760px){:root{--sidebar:0px;--files:0px}.app{grid-template-columns:1fr}.file-panel,.files-toggle{display:none!important}.sidebar{position:fixed;z-index:8;left:0;top:0;bottom:0;width:260px;transform:translateX(-100%);transition:.2s;box-shadow:8px 0 30px rgba(0,0,0,.08)}.sidebar.open{transform:translateX(0)}.mobile-menu{display:grid;place-items:center;width:36px;height:36px;border:1px solid var(--border);border-radius:9px;background:#fff}.topbar{padding:0 10px}.select{max-width:140px}.workspace-state{display:none}.back{display:none}.composer-wrap{left:0}.welcome h1{font-size:34px}.message.user{max-width:90%}}
.provider-add{height:36px;border:1px solid var(--border);border-radius:9px;background:#fff;padding:0 10px;cursor:pointer;color:#555b66;font-weight:650}.provider-add:hover{background:#f5f5f6}.provider-modal{position:fixed;inset:0;z-index:30;background:rgba(20,22,28,.28);display:none;place-items:center;padding:24px}.provider-modal.open{display:grid}.provider-dialog{width:min(680px,100%);max-height:min(720px,calc(100vh - 48px));overflow:hidden;border:1px solid #dedfe4;border-radius:20px;background:#fff;box-shadow:0 28px 80px rgba(0,0,0,.18);display:flex;flex-direction:column}.provider-head{display:flex;align-items:flex-start;gap:12px;padding:22px}.provider-head h2{margin:0;font-size:22px}.provider-head p{margin:5px 0 0;color:#858a95;font-size:12px}.provider-close{margin-left:auto;width:34px;height:34px;border:0;border-radius:9px;background:#f4f4f5;cursor:pointer;font-size:18px}.provider-list{padding:0 22px 22px;display:grid;gap:9px}.provider-choice{display:flex;align-items:center;gap:12px;width:100%;padding:14px;border:1px solid #e4e5e8;border-radius:13px;background:#fff;text-align:left;cursor:pointer}.provider-choice:hover{background:#f8f8f9}.provider-copy{min-width:0;flex:1}.provider-copy strong{display:block;color:#252932}.provider-copy span{display:block;margin-top:3px;color:#8b909a;font-size:11px}.provider-status{font-size:11px;color:#29a36a}.provider-frame{width:100%;height:500px;border:0;border-top:1px solid #ececf0;display:none}.provider-dialog.configuring .provider-list{display:none}.provider-dialog.configuring .provider-frame{display:block}
</style>
</head>
<body>
<div class="app">
  <aside class="sidebar" id="sidebar">
    <div class="side-head"><div class="mark">L</div><div class="brand">Luna Brain</div><button class="side-icon" id="chatSearchToggle" title="搜索聊天">⌕</button></div>
    <div class="side-actions"><button class="new-chat" id="newChat" title="新建对话"><span class="compose-icon">✎</span><span>新对话</span></button></div>
    <div class="chat-search-wrap" id="chatSearchWrap"><input class="chat-search" id="chatSearch" placeholder="搜索聊天" autocomplete="off"></div>
    <div class="history" id="history"><div class="history-title">聊天</div></div>
    <div class="side-foot"><a href="/app/connect">← 返回 Luna Cloud</a></div>
  </aside>
  <main class="main">
    <header class="topbar">
      <button class="mobile-menu" id="mobileMenu">☰</button>
      <div class="model-controls">
        <select class="select" id="goalSelect" aria-label="Goal" title="普通对话不会写回 Goal；选择 Goal 后会使用其连续性并在成功运行后写回 checkpoint" style="max-width:220px"><option value="">普通对话</option></select>
        <select class="select" id="providerSelect" aria-label="Provider"></select>
        <select class="select" id="modelView" aria-label="Model view" style="max-width:92px"><option value="common">常用</option><option value="free">免费</option><option value="all">全部</option></select>
        <input class="select" id="modelSearch" aria-label="Search models" placeholder="搜索模型" style="max-width:140px">
        <select class="select" id="modelSelect" aria-label="Model"></select>
      </div>
      <div class="workspace-state"><span class="state-dot" id="stateDot"></span><span id="stateText">Workspace</span></div>
      <button class="files-toggle" id="filesToggle" type="button">我的电脑</button>
      <a class="back" href="/app">返回 Workspace</a>
    </header>
    <section class="content" id="content">
      <div class="welcome" id="welcome"><div class="welcome-inner"><div class="spark">✦</div><h1>我能帮你做什么？</h1><p>这是你的 Luna Brain。它会使用当前 Workspace、长期状态和已授权的工具完成工作；新开对话不会删除你的项目、Goal 或 Memory。</p><div class="suggestions"><button class="suggestion">看看我的 Workspace 最近做到哪里了</button><button class="suggestion">继续当前最重要的开发任务</button><button class="suggestion">帮我做一个网站并给我预览地址</button></div></div></div>
      <div class="messages" id="messages" style="display:none"></div>
      <div class="setup" id="setup"><div class="setup-card"><div style="font-size:30px">✦</div><h2 id="setupTitle">正在准备 Luna Brain</h2><p id="setupText">正在检查模型和 Workspace 授权。</p><div class="setup-actions" id="setupActions"></div><div class="small-status" id="setupStatus"></div></div></div>
    </section>
    <div class="composer-wrap"><div class="composer"><textarea id="prompt" placeholder="告诉 Luna Brain 你想完成什么…" rows="2"></textarea><div class="composer-actions"><span class="hint">Enter 发送 · Shift+Enter 换行</span><button class="send" id="send" title="发送">↑</button></div></div></div>
  </main>
  <aside class="file-panel" id="filePanel">
    <div class="file-head"><div><strong>我的电脑</strong><div class="mini">当前 Workspace</div></div><div class="file-head-actions"><button class="archive-btn" id="downloadSelected" type="button" disabled>打包下载</button><button class="upload-btn" id="uploadFiles" type="button">上传</button><button class="refresh-btn" id="refreshFiles" type="button" title="刷新">↻</button></div><input id="fileInput" type="file" multiple hidden></div>
    <div class="file-panel-inner"><div class="file-drop-note">把文件拖到这里<br>上传到当前目录</div>
      <div class="file-path" id="filePath"></div>
      <div class="file-list" id="fileList"><div class="file-empty">正在读取 Workspace…</div></div>
      <div class="file-preview" id="filePreview"><div class="file-preview-head"><button id="closePreview" type="button">← 返回</button><div class="file-preview-name" id="filePreviewName"></div><a class="preview-download" id="previewDownload" href="#">下载</a></div><pre id="filePreviewContent"></pre></div>
    </div>
  </aside>
</div>
<div class="provider-modal" id="providerModal" aria-hidden="true"><div class="provider-dialog" id="providerDialog"><div class="provider-head"><div><h2>添加 Provider</h2><p>API Key 直接保存到 Luna Cloud Secret Store，不进入 Brain 或 Workspace。</p></div><button class="provider-close" id="providerClose" type="button" title="关闭">×</button></div><div class="provider-list" id="providerList"></div><iframe class="provider-frame" id="providerFrame" title="安全配置 Provider"></iframe></div></div>
<div class="toast" id="toast"></div>
<script>
(() => {
  const product=window.__BRAIN_PRODUCT__||{id:'luna',name:'Luna Brain',agentLabel:'Luna',uiMode:'workbench',mcpLabel:'Workspace',returnUrl:'/app',features:{goals:true,files:true}};
  const features=product.features||{goals:true,files:true};
  const state = { csrf:'', providers:[], goals:[], chats:[], activeChat:null, running:null, polling:null, chatSearch:'', models:new Map(), runViews:new Map(), boot:null, workspacePath:'.', filesOpen:Boolean(features.files), previewPath:'', fileTransferCsrf:'', maxUploadBytes:25*1024*1024, selectedFiles:new Map() };
  const $ = id => document.getElementById(id);
  const els = {sidebar:$('sidebar'),history:$('history'),chatSearchWrap:$('chatSearchWrap'),chatSearch:$('chatSearch'),goal:$('goalSelect'),provider:$('providerSelect'),providerModal:$('providerModal'),providerDialog:$('providerDialog'),providerList:$('providerList'),providerFrame:$('providerFrame'),model:$('modelSelect'),modelView:$('modelView'),modelSearch:$('modelSearch'),content:$('content'),welcome:$('welcome'),messages:$('messages'),setup:$('setup'),setupTitle:$('setupTitle'),setupText:$('setupText'),setupActions:$('setupActions'),setupStatus:$('setupStatus'),prompt:$('prompt'),send:$('send'),dot:$('stateDot'),stateText:$('stateText'),toast:$('toast'),filesToggle:$('filesToggle'),filePanel:$('filePanel'),filePath:$('filePath'),fileList:$('fileList'),filePreview:$('filePreview'),filePreviewName:$('filePreviewName'),filePreviewContent:$('filePreviewContent'),previewDownload:$('previewDownload')};
  const lastChatKey=(product.id||'brain')+':brain:last-chat';
  const modelUiKey=(product.id||'brain')+':brain:model-ui';
  const providerSetupOrigin=(()=>{try{return new URL(product.providerQuickUrl||location.href,location.href).origin;}catch{return location.origin;}})();
  function readModelUi(){try{return JSON.parse(localStorage.getItem(modelUiKey)||'{}')||{};}catch{return {};}}
  function saveModelUi(){const value={provider:els.provider.value,modelView:els.modelView.value,modelSearch:els.modelSearch.value,model:els.model.value};try{localStorage.setItem(modelUiKey,JSON.stringify(value));if(state.activeChat)localStorage.setItem(lastChatKey,state.activeChat.brainSessionId);}catch{}}
  function forgetLastChat(){try{localStorage.removeItem(lastChatKey);}catch{}}

  function toast(text){ els.toast.textContent=text; els.toast.classList.add('show'); setTimeout(()=>els.toast.classList.remove('show'),2200); }
  async function api(path, options={}) {
    const headers = new Headers(options.headers || {});
    if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type','application/json');
    if (options.method && options.method !== 'GET' && state.csrf) headers.set('X-CSRF-Token', state.csrf);
    const res = await fetch(path, {...options, headers});
    const text = await res.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = {error:text}; }
    if (!res.ok) {
      if((res.status===401&&body.error==='provider_refresh_required')||(res.status===409&&body.error==='mcp_relaunch_required')){
        const authUrl=product.authLaunchUrl||(product.id==='agentroom'?'/app/agentroom-ai':'/app/connect');
        try{window.top.location.href=authUrl;}catch{location.href=authUrl;}
      }
      throw new Error(body.error || body.message || ('HTTP '+res.status));
    }
    return body;
  }

  function showSetup(title,text,actions=[],status=''){
    els.setupTitle.textContent=title; els.setupText.textContent=text; els.setupActions.replaceChildren(); els.setupStatus.textContent=status;
    actions.forEach(a=>{ const node=document.createElement(a.href?'a':'button'); node.className=a.secondary?'secondary':'primary'; node.textContent=a.label; if(a.href) node.href=a.href; else node.onclick=a.onclick; els.setupActions.appendChild(node); });
    els.setup.style.display='grid';
  }
  function hideSetup(){ els.setup.style.display='none'; }
  const providerCatalog=[{id:'deepseek',name:'DeepSeek',secret:'DEEPSEEK_API_KEY',hint:'DeepSeek 官方 API · 默认 deepseek-chat'},{id:'openrouter',name:'OpenRouter',secret:'OPENROUTER_API_KEY',hint:'一个 Key 使用多家模型'},{id:'stepfun',name:'StepFun',secret:'STEPFUN_API_KEY',hint:'阶跃星辰官方 API'}];
  function closeProviderModal(){els.providerModal.classList.remove('open');els.providerModal.setAttribute('aria-hidden','true');els.providerDialog.classList.remove('configuring');els.providerFrame.removeAttribute('src');}
  function openProviderModal(){els.providerList.replaceChildren();providerCatalog.forEach(p=>{const configured=Boolean(providerById(p.id));const b=document.createElement('button');b.type='button';b.className='provider-choice';const copy=document.createElement('span');copy.className='provider-copy';const strong=document.createElement('strong');strong.textContent=p.name;const hint=document.createElement('span');hint.textContent=p.hint;copy.append(strong,hint);const status=document.createElement('span');status.className='provider-status';status.textContent=configured?'已配置 · 可替换':'添加';b.append(copy,status);b.onclick=()=>{els.providerDialog.classList.add('configuring');els.providerFrame.src=(product.providerQuickUrl||'/app/secrets/quick')+'?name='+encodeURIComponent(p.secret);};els.providerList.appendChild(b);});els.providerModal.classList.add('open');els.providerModal.setAttribute('aria-hidden','false');}
  function setWorkspaceReady(ready){ els.dot.classList.toggle('ready',ready); els.stateText.textContent=ready?(product.mcpLabel+' 已连接'):(product.mcpLabel+' 未授权'); }

  function joinWorkspacePath(base,name){ return !base||base==='.'?name:base+'/'+name; }
  function renderWorkspacePath(path){
    els.filePath.replaceChildren();
    const root=document.createElement('button');root.className='crumb';root.textContent='Workspace';root.onclick=()=>loadWorkspaceFiles('.');els.filePath.appendChild(root);
    if(path&&path!=='.'){
      let built='';
      path.split('/').filter(Boolean).forEach(part=>{const sep=document.createElement('span');sep.className='crumb-sep';sep.textContent='/';els.filePath.appendChild(sep);built=built?built+'/'+part:part;const b=document.createElement('button');b.className='crumb';b.textContent=part;const target=built;b.onclick=()=>loadWorkspaceFiles(target);els.filePath.appendChild(b);});
    }
  }
  function updateArchiveButton(){const button=$('downloadSelected');const count=state.selectedFiles.size;button.disabled=count===0;button.textContent=count?('打包下载 '+count):'打包下载';}
  async function loadWorkspaceFiles(path='.'){
    state.workspacePath=path||'.';state.selectedFiles.clear();updateArchiveButton(); renderWorkspacePath(state.workspacePath); els.filePreview.classList.remove('open');
    els.fileList.innerHTML='<div class="file-empty">正在读取 Workspace…</div>';
    try{
      const result=await api('api/workspace/list?path='+encodeURIComponent(state.workspacePath));
      const entries=result.entries||[]; els.fileList.replaceChildren();
      if(!entries.length){els.fileList.innerHTML='<div class="file-empty">这个目录是空的</div>';return;}
      entries.sort((a,b)=>a.type===b.type?a.name.localeCompare(b.name):(a.type==='dir'?-1:1)).forEach(entry=>{const row=document.createElement('div');row.className='file-item';const target=joinWorkspacePath(state.workspacePath,entry.name);const select=document.createElement('input');select.type='checkbox';select.className='file-select';select.title='选择后打包下载';select.onclick=event=>event.stopPropagation();select.onchange=()=>{if(select.checked)state.selectedFiles.set(target,entry.type);else state.selectedFiles.delete(target);updateArchiveButton();};const icon=document.createElement('span');icon.className='file-icon';icon.textContent=entry.type==='dir'?'📁':'📄';const name=document.createElement('span');name.className='file-name';name.textContent=entry.name;row.append(select,icon,name);row.onclick=()=>entry.type==='dir'?loadWorkspaceFiles(target):openWorkspaceFile(target);if(entry.type==='file'){const dl=document.createElement('button');dl.className='file-download';dl.type='button';dl.title='下载';dl.textContent='↓';dl.onclick=(event)=>{event.stopPropagation();window.location.href='api/workspace/download?path='+encodeURIComponent(target);};row.appendChild(dl);}els.fileList.appendChild(row);});
    }catch(e){els.fileList.innerHTML='<div class="file-empty">读取失败 · '+String(e.message||e)+'</div>';}
  }
  async function openWorkspaceFile(path){
    state.previewPath=path;els.filePreviewName.textContent=path;els.previewDownload.href='api/workspace/download?path='+encodeURIComponent(path);els.filePreviewContent.textContent='正在读取…';els.filePreview.classList.add('open');
    try{const result=await api('api/workspace/file?path='+encodeURIComponent(path));els.filePreviewContent.textContent=result.content+(result.truncated?(String.fromCharCode(10,10)+'… 文件较大，只显示前 120KB'):'');}catch(e){els.filePreviewContent.textContent='无法预览这个文件：'+String(e.message||e);}
  }
  async function ensureFileTransferSession(){
    if(state.fileTransferCsrf)return;
    const res=await fetch('/app/api/file-transfer-session',{headers:{Accept:'application/json'}});
    const text=await res.text();let body={};try{body=text?JSON.parse(text):{};}catch{body={error:text};}
    if(!res.ok)throw new Error(body.error||body.message||('HTTP '+res.status));
    state.fileTransferCsrf=String(body.csrf||'');state.maxUploadBytes=Number(body.max_upload_bytes||state.maxUploadBytes);
    if(!state.fileTransferCsrf)throw new Error('文件传输会话不可用');
  }
  async function uploadWorkspaceFiles(files){
    const list=Array.from(files||[]);if(!list.length)return;
    await ensureFileTransferSession();
    for(const file of list){
      if(file.size>state.maxUploadBytes)throw new Error(file.name+' 超过单文件上传限制');
      const target=joinWorkspacePath(state.workspacePath,file.name);
      const res=await fetch('/app/workspace/upload?path='+encodeURIComponent(target),{method:'POST',headers:{'X-CSRF-Token':state.fileTransferCsrf,'Content-Type':file.type||'application/octet-stream'},body:file});
      const text=await res.text();let body={};try{body=text?JSON.parse(text):{};}catch{body={error:text};}
      if(res.status===403){state.fileTransferCsrf='';}
      if(!res.ok)throw new Error(file.name+'：'+(body.error||body.message||('HTTP '+res.status)));
    }
    toast(list.length===1?'已上传 '+list[0].name:'已上传 '+list.length+' 个文件');
    await loadWorkspaceFiles(state.workspacePath);
  }
  async function downloadWorkspaceArchive(){
    const items=Array.from(state.selectedFiles.entries()).map(([path,type])=>({path,type}));if(!items.length)return;
    const button=$('downloadSelected');button.disabled=true;
    try{
      const res=await fetch('api/workspace/archive',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrf},body:JSON.stringify({items})});
      if(!res.ok){const text=await res.text();let body={};try{body=text?JSON.parse(text):{};}catch{body={error:text};}throw new Error(body.error||body.message||('HTTP '+res.status));}
      const blob=await res.blob();const href=URL.createObjectURL(blob);const link=document.createElement('a');link.href=href;link.download='workspace-files.zip';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(href),1000);
      toast('已打包下载 '+items.length+' 项');
    }finally{updateArchiveButton();}
  }
  function toggleFiles(){state.filesOpen=!state.filesOpen;document.querySelector('.app')?.classList.toggle('files-hidden',!state.filesOpen);els.filesToggle.textContent=state.filesOpen?'隐藏电脑':'我的电脑';}

  function renderGoals(preferred=''){
    els.goal.replaceChildren();const plain=document.createElement('option');plain.value='';plain.textContent='普通对话';els.goal.appendChild(plain);
    state.goals.forEach(goal=>{const option=document.createElement('option');option.value=goal.id;option.textContent=(goal.status==='active'?'Goal · ':'已结束 · ')+goal.title;els.goal.appendChild(option);});
    els.goal.value=state.goals.some(goal=>goal.id===preferred)?preferred:'';
  }
  async function loadGoals(preferred=''){
    try{const result=await api('api/goals');state.goals=result.goals||[];renderGoals(preferred);}catch{state.goals=[];renderGoals('');}
  }
  function providerById(id){ return state.providers.find(p=>p.id===id); }
  const commonOpenRouterModelIds=[
    'anthropic/claude-opus-5',
    'anthropic/claude-fable-5',
    'deepseek/deepseek-v4.1-flash',
    'deepseek/deepseek-v4-flash',
    'deepseek/deepseek-v4-pro-0813',
    'moonshotai/kimi-k3',
    'z-ai/glm-5.3',
    'openai/gpt-5.6-sol',
    'openai/gpt-5.6-terra'
  ];
  async function loadModels(provider){
    if (state.models.has(provider)) return state.models.get(provider);
    try {
      const result = await api('api/models?provider='+encodeURIComponent(provider));
      state.models.set(provider,result.models||[]); return result.models||[];
    } catch(e){ const p=providerById(provider); const fallback=p?[{id:p.defaultModel,name:p.defaultModel}]:[]; state.models.set(provider,fallback); return fallback; }
  }
  async function populateModels(provider, preferred, preservePreferred=false){
    const models=await loadModels(provider); const openrouter=provider==='openrouter';
    const managedEmbedded=product.uiMode==='embedded'&&provider==='luna-free';
    els.modelView.style.display=openrouter&&!managedEmbedded?'block':'none';
    els.modelSearch.style.display=openrouter&&!managedEmbedded?'block':'none';
    els.model.style.display=managedEmbedded?'none':'block';
    let visible=models;
    if(openrouter){const view=els.modelView.value||'common';const query=els.modelSearch.value.trim().toLowerCase();if(view==='free')visible=visible.filter(m=>m.free);else if(view==='common'){const byId=new Map(visible.map(m=>[m.id,m]));visible=commonOpenRouterModelIds.map(id=>byId.get(id)).filter(Boolean);}if(query)visible=visible.filter(m=>(m.id+' '+(m.name||'')).toLowerCase().includes(query));}
    const wanted=managedEmbedded?(providerById(provider)?.defaultModel||''):(preferred||providerById(provider)?.defaultModel);
    if(!managedEmbedded&&preservePreferred&&wanted&&!visible.some(m=>m.id===wanted)){const current=models.find(m=>m.id===wanted);if(current)visible=[{...current,current:true},...visible];}
    els.model.replaceChildren();
    visible.forEach(m=>{ const o=document.createElement('option'); o.value=m.id; const base=m.name && m.name!==m.id ? m.name+' · '+m.id : m.id; o.textContent=(m.current?'当前 · ':'')+(m.free?'免费 · ':'')+base; els.model.appendChild(o); });
    if(wanted&&visible.some(m=>m.id===wanted))els.model.value=wanted;
  }
  async function setupSelectors(preferredProvider, preferredModel, preferredGoal=''){
    renderGoals(preferredGoal);els.provider.replaceChildren();
    const freeGroup=document.createElement('optgroup');freeGroup.label=product.agentLabel+' 免费';
    const mineGroup=document.createElement('optgroup');mineGroup.label='我的 Provider';
    state.providers.forEach(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=p.id==='luna-free'?(product.agentLabel+' 免费'):p.name;(p.id==='luna-free'?freeGroup:mineGroup).appendChild(o);});
    if(freeGroup.children.length)els.provider.appendChild(freeGroup);if(mineGroup.children.length)els.provider.appendChild(mineGroup);
    const manageGroup=document.createElement('optgroup');manageGroup.label='Provider 管理';const addOption=document.createElement('option');addOption.value='__add_provider__';addOption.textContent='＋ 添加 Provider';manageGroup.appendChild(addOption);els.provider.appendChild(manageGroup);
    const provider=preferredProvider && providerById(preferredProvider)?preferredProvider:(state.providers[0]?.id||'');
    if(provider){els.provider.value=provider;await populateModels(provider,preferredModel,true);}
  }

  function closeChatMenus(){document.querySelectorAll('.chat-menu.open').forEach(menu=>menu.classList.remove('open'));document.querySelectorAll('.chat-more.open').forEach(button=>button.classList.remove('open'));}
  async function renameChat(chat){
    const title=window.prompt('重命名聊天',chat.title||'New chat');if(title===null)return;const clean=title.trim();if(!clean)return;
    try{const result=await api('api/chats/'+encodeURIComponent(chat.brainSessionId),{method:'PATCH',body:JSON.stringify({title:clean})});chat.title=result.chat?.title||clean;if(state.activeChat?.brainSessionId===chat.brainSessionId)state.activeChat.title=chat.title;renderHistory();}catch(e){toast(e.message);}
  }
  async function deleteChat(chat){
    if(state.running&&state.activeChat?.brainSessionId===chat.brainSessionId){toast('这条聊天还在运行，请先停止后再删除');return;}
    if(!window.confirm('删除“'+(chat.title||'这条聊天')+'”？'+String.fromCharCode(10,10)+'聊天记录会从 '+product.name+' 中删除，此操作不能撤销。'))return;
    try{
      await api('api/chats/'+encodeURIComponent(chat.brainSessionId),{method:'DELETE',body:'{}'});
      const wasActive=state.activeChat?.brainSessionId===chat.brainSessionId;state.chats=state.chats.filter(item=>item.brainSessionId!==chat.brainSessionId);
      if(wasActive){const next=state.chats[0];if(next)await openChat(next);else showWelcome();}else renderHistory();
    }catch(e){toast(e.message);}
  }
  function renderHistory(){
    els.history.replaceChildren(); const h=document.createElement('div');h.className='history-title';h.textContent='聊天';els.history.appendChild(h);
    const q=state.chatSearch.trim().toLowerCase();const visible=state.chats.filter(chat=>!q||String(chat.title||'New chat').toLowerCase().includes(q));
    if(!visible.length){const empty=document.createElement('div');empty.className='history-empty';empty.textContent=q?'没有匹配的聊天':'还没有聊天';els.history.appendChild(empty);return;}
    visible.forEach(chat=>{
      const active=state.activeChat?.brainSessionId===chat.brainSessionId;const row=document.createElement('div');row.className='chat-row'+(active?' active':'');
      const b=document.createElement('button');b.className='chat-link';b.textContent=chat.title||'New chat';b.title=chat.title||'New chat';b.onclick=()=>{closeChatMenus();openChat(chat);};
      const more=document.createElement('button');more.className='chat-more';more.textContent='…';more.title='聊天选项';more.setAttribute('aria-label','聊天选项');
      const menu=document.createElement('div');menu.className='chat-menu';
      const rename=document.createElement('button');rename.textContent='✎  重命名';rename.onclick=event=>{event.stopPropagation();closeChatMenus();void renameChat(chat);};
      const remove=document.createElement('button');remove.className='danger';remove.textContent='🗑  删除';remove.onclick=event=>{event.stopPropagation();closeChatMenus();void deleteChat(chat);};
      menu.append(rename,remove);more.onclick=event=>{event.stopPropagation();const opening=!menu.classList.contains('open');closeChatMenus();if(opening){const rect=more.getBoundingClientRect();menu.style.left=Math.max(8,rect.right-150)+'px';menu.style.top=Math.min(innerHeight-110,rect.bottom+4)+'px';menu.classList.add('open');more.classList.add('open');}};
      row.append(b,more,menu);els.history.appendChild(row);
    });
  }
  function appendInlineMarkdown(parent,text){
    const source=String(text||''),tick=String.fromCharCode(96);let pos=0,strong=null,code=null,current=parent;
    const nextMarker=(from)=>{const bold=source.indexOf('**',from),inline=source.indexOf(tick,from);if(bold<0)return inline;if(inline<0)return bold;return Math.min(bold,inline);};
    while(pos<source.length){
      if(!code&&source.startsWith('**',pos)){if(strong){strong=null;current=parent;}else{strong=document.createElement('strong');parent.appendChild(strong);current=strong;}pos+=2;continue;}
      if(source.charAt(pos)===tick){if(code){code=null;current=strong||parent;}else{code=document.createElement('code');(strong||parent).appendChild(code);current=code;}pos+=1;continue;}
      const next=nextMarker(pos);const end=next<0?source.length:next;current.appendChild(document.createTextNode(source.slice(pos,end)));pos=end;
    }
  }
  function renderMarkdown(text){
    const root=document.createElement('div');root.className='markdown-body';
    const lines=String(text||'').split(String.fromCharCode(10)).map(line=>line.endsWith(String.fromCharCode(13))?line.slice(0,-1):line); const fence=String.fromCharCode(96).repeat(3);
    let list=null,listType='',inCode=false,codeLines=[];
    const closeList=()=>{list=null;listType='';};
    const flushCode=()=>{const pre=document.createElement('pre');const code=document.createElement('code');code.textContent=codeLines.join(String.fromCharCode(10));pre.appendChild(code);root.appendChild(pre);codeLines=[];};
    for(const raw of lines){const line=raw.trimEnd();const trimmed=line.trim();
      if(trimmed.startsWith(fence)){closeList();if(inCode){flushCode();inCode=false;}else{inCode=true;codeLines=[];}continue;}
      if(inCode){codeLines.push(raw);continue;}
      if(!trimmed){closeList();continue;}
      let headingLevel=0;while(headingLevel<4&&trimmed.charAt(headingLevel)==='#')headingLevel++;if(headingLevel>0&&trimmed.charAt(headingLevel)===' '){closeList();const h=document.createElement('h'+headingLevel);appendInlineMarkdown(h,trimmed.slice(headingLevel+1));root.appendChild(h);continue;}
      if(trimmed.length>=3&&Array.from(trimmed).every(ch=>ch==='-')){closeList();root.appendChild(document.createElement('hr'));continue;}
      if(trimmed.startsWith('>')){closeList();const q=document.createElement('blockquote');appendInlineMarkdown(q,trimmed.slice(1).trimStart());root.appendChild(q);continue;}
      const unordered=trimmed.startsWith('- ')||trimmed.startsWith('* ');const dot=trimmed.indexOf('. ');const ordered=dot>0&&Array.from(trimmed.slice(0,dot)).every(ch=>ch>='0'&&ch<='9');
      if(unordered||ordered){const nextType=ordered?'ol':'ul';if(!list||listType!==nextType){closeList();list=document.createElement(nextType);listType=nextType;root.appendChild(list);}const li=document.createElement('li');appendInlineMarkdown(li,unordered?trimmed.slice(2):trimmed.slice(dot+2));list.appendChild(li);continue;}
      closeList();const p=document.createElement('p');appendInlineMarkdown(p,line);root.appendChild(p);
    }
    if(inCode)flushCode();return root;
  }
  function formatElapsed(ms){const total=Math.max(0,Math.floor(Number(ms||0)/1000));if(total<60)return total+' 秒';const minutes=Math.floor(total/60),seconds=total%60;return minutes+' 分'+(seconds?String(seconds).padStart(2,'0')+' 秒':'');}
  function activityAgo(iso){const at=Date.parse(iso||'');if(!Number.isFinite(at))return '刚刚';const seconds=Math.max(0,Math.floor((Date.now()-at)/1000));if(seconds<3)return '刚刚';if(seconds<60)return seconds+' 秒前';const minutes=Math.floor(seconds/60);return minutes<60?minutes+' 分钟前':Math.floor(minutes/60)+' 小时前';}
  function toolActivityLabel(name){const value=String(name||'工具');if(value==='luna.capabilities')return '检查 AI 电脑能力';if(value==='workspace.read')return '读取 Workspace';if(value==='workspace.write')return '写入 Workspace';if(value==='workspace.manage')return '整理 Workspace 文件';if(value==='code.patch')return '修改代码';if(value==='project.execute')return '运行测试 / 构建';if(value==='project.dependencies')return '准备项目依赖';if(value==='system.execute')return '执行系统命令';if(value==='git.read')return '检查 Git 状态';if(value==='git.remote')return '访问 Git 仓库';if(value==='artifact.read')return '读取交付文件';if(value==='artifact.import')return '导入文件';if(value==='checkpoint.read')return '读取工作断点';if(value==='checkpoint.write')return '保存工作断点';if(value==='cloud.render')return '打开交互结果';if(value==='cloud.control')return '调用 Luna Cloud 能力';return '调用 '+value;}
  function mutationTool(name){return ['code.patch','workspace.write','workspace.manage','artifact.import','project.dependencies','git.remote'].includes(String(name||''));}
  function verificationTool(name){return ['workspace.read','git.read','project.execute','artifact.read','cloud.render','cloud.control'].includes(String(name||''));}
  function phaseTime(value){const at=Date.parse(value||'');return Number.isFinite(at)?at:Date.now();}
  function closeActivityPhase(view,stateName='done',summaryText='',endedAt=''){
    const phase=view.active;if(!phase)return;
    const end=phaseTime(endedAt);phase.node.open=true;phase.node.classList.remove('active','done','error');phase.node.classList.add(stateName);
    const elapsed=Math.max(0,end-phase.startedAt);phase.meta.textContent=elapsed>=1000?'· '+formatElapsed(elapsed):'';
    const summary=summaryText||phase.completeSummary;if(summary){phase.body.textContent=summary;phase.result.textContent=summary;phase.result.title=summary;}
    view.active=null;
  }
  function addActivityPhase(view,key,title,body,kind='work',completeSummary='',startedAt=''){
    const existing=view.phaseByKey.get(key);
    if(existing){if(view.active!==existing){closeActivityPhase(view,'done','',startedAt);existing.node.open=true;existing.node.classList.remove('done','error');existing.node.classList.add('active');existing.result.textContent='';view.active=existing;}existing.kind=kind;if(title)existing.label.textContent=title;if(body!==undefined&&body!==null&&body!=='')existing.body.textContent=body;if(completeSummary)existing.completeSummary=completeSummary;return existing;}
    closeActivityPhase(view,'done','',startedAt);
    const node=document.createElement('details');node.className='activity-phase active';node.open=true;
    const summary=document.createElement('summary');const dot=document.createElement('span');dot.className='phase-dot';const label=document.createElement('span');label.className='phase-title';label.textContent=title;const result=document.createElement('span');result.className='phase-result';const meta=document.createElement('span');meta.className='phase-meta';summary.append(dot,label,result,meta);
    const detail=document.createElement('div');detail.className='phase-body';detail.textContent=body||'';node.append(summary,detail);view.phases.appendChild(node);
    const phase={key,node,label,result,meta,body:detail,kind,completeSummary,startedAt:phaseTime(startedAt)};view.active=phase;view.phaseByKey.set(key,phase);return phase;
  }
  function createRunActivity(run,append=true){
    const existing=state.runViews.get(run.id);if(existing)return existing;
    const root=document.createElement('div');root.className='run-activity running';root.dataset.runId=run.id;
    const head=document.createElement('div');head.className='activity-head';const orb=document.createElement('span');orb.className='activity-orb';const title=document.createElement('span');title.textContent=product.agentLabel+' 正在工作';const meta=document.createElement('span');meta.className='activity-meta';head.append(orb,title,meta);
    const phases=document.createElement('div');phases.className='activity-phases';root.append(head,phases);
    const view={runId:run.id,root,title,meta,phases,phaseByKey:new Map(),toolCalls:0,reasoningRounds:0,verificationMode:false,active:null,model:run.model||'',startedAt:run.startedAt||run.createdAt||new Date().toISOString(),lastActivityAt:run.startedAt||run.createdAt||new Date().toISOString(),status:run.status};
    state.runViews.set(run.id,view);if(append)els.messages.appendChild(root);updateRunActivity(view,run);return view;
  }
  function updateRunActivity(view,run){
    view.status=run.status||view.status;const terminal=['completed','failed','cancelled'].includes(view.status);const start=Date.parse(run.startedAt||view.startedAt||run.createdAt||'');const finish=terminal?Date.parse(run.finishedAt||run.updatedAt||''):Date.now();const elapsed=Number.isFinite(start)&&Number.isFinite(finish)?Math.max(0,finish-start):0;
    view.root.classList.remove('running','completed','failed','cancelled');view.root.classList.add(terminal?view.status:'running');
    if(view.status==='completed'){view.title.textContent='工作过程';view.meta.textContent='已完成 · '+formatElapsed(elapsed);return;}
    if(view.status==='failed'){view.title.textContent='工作过程';view.meta.textContent='失败 · '+formatElapsed(elapsed);return;}
    if(view.status==='cancelled'){view.title.textContent='工作过程';view.meta.textContent='已停止 · '+formatElapsed(elapsed);return;}
    const quiet=Date.now()-Date.parse(view.lastActivityAt||view.startedAt||'');const kind=view.active?.kind||'';
    if(kind==='waiting'){
      view.title.textContent='等待模型响应';
      if(view.active)view.active.body.textContent=quiet>15000?'模型服务响应较慢，'+product.agentLabel+' 仍在等待；如果上游长时间无输出，会在安全条件下自动重试。':'请求已发送给模型服务，正在等待首个有效响应。';
    }else if(kind==='reasoning'){view.title.textContent='模型正在推理';if(view.active)view.active.body.textContent='模型正在分析下一步 · 已持续 '+formatElapsed(Date.now()-view.active.startedAt)+'。这里展示实时工作状态，不展开原始内部思维。';}
    else if(kind==='toolbuild'){view.title.textContent='正在生成操作';if(view.active)view.active.body.textContent='模型已经决定下一步，正在组织工具调用参数。';}
    else if(kind==='compact')view.title.textContent='正在压缩上下文';
    else if(kind==='tool')view.title.textContent='正在执行';
    else if(kind==='verify')view.title.textContent='正在验证结果';
    else if(kind==='answer')view.title.textContent='正在整理回答';
    else if(kind==='start')view.title.textContent='正在理解需求';
    else view.title.textContent=quiet>15000?'等待下一步':(product.agentLabel+' 正在工作');
    view.meta.textContent=formatElapsed(elapsed)+' · 最近活动 '+activityAgo(view.lastActivityAt);
  }
  function applyActivityEvent(view,event){
    if(event.createdAt)view.lastActivityAt=event.createdAt;const at=event.createdAt||new Date().toISOString();
    if(event.type==='run.started'){
      addActivityPhase(view,'start:'+event.seq,'理解需求','已接收请求，正在进入本轮工作。','start','需求已进入执行流程。',at);return;
    }
    if(event.type==='provider.waiting'){
      const afterTool=view.toolCalls>0;addActivityPhase(view,'waiting:'+event.seq,afterTool?'等待模型继续':'等待模型响应',afterTool?'工具结果已经返回给模型，等待它决定下一步。':'请求已发送给模型服务，正在等待首个有效响应。','waiting',afterTool?'模型已接收工具结果并继续工作。':'模型已开始响应。',at);return;
    }
    if(event.type==='model.reasoning'){
      if(view.active?.kind==='reasoning'){view.active.body.textContent='模型正在分析下一步 · 已持续 '+formatElapsed(Date.now()-view.active.startedAt)+' · 最近活动 '+activityAgo(view.lastActivityAt)+'。这里展示实时工作状态，不展开原始内部思维。';return;}
      view.reasoningRounds+=1;const title=view.reasoningRounds>1?'模型推理 · 第 '+view.reasoningRounds+' 轮':'模型推理';
      addActivityPhase(view,'reasoning:'+event.seq,title,'模型正在持续推理；这里展示的是可观察状态，不展开原始内部思维。','reasoning','已形成下一步工作方向。',at);return;
    }
    if(event.type==='model.tool_building'){
      const label=event.name?toolActivityLabel(event.name):'下一步操作';
      addActivityPhase(view,'toolbuild:'+event.seq,'生成操作 · '+label,'模型已经决定下一步，正在生成工具调用参数；参数完成后才会真正执行。','toolbuild','操作参数已生成。',at);return;
    }
    if(event.type==='context.compaction'){
      const key='compact:'+(event.compactionId||event.seq),detail=event.detail||'正在整理较早历史，保留近期工作上下文。';
      if(event.phase==='started'){addActivityPhase(view,key,'压缩上下文',detail,'compact','上下文压缩完成。',at);return;}
      if(event.phase==='pruned'){addActivityPhase(view,'compact-prune:'+event.seq,'修剪大型工具输出',detail,'compact','大型工具输出已修剪。',at);return;}
      if(event.phase==='summarized'){addActivityPhase(view,key,'压缩上下文',detail+(event.model?(String.fromCharCode(10)+'摘要模型：'+event.model):''),'compact','上下文压缩完成。',at);return;}
      const phase=view.phaseByKey.get(key);if(phase&&view.active!==phase){view.active=phase;phase.node.open=true;phase.node.classList.add('active');}
      if(event.phase==='failed'){closeActivityPhase(view,'error',detail,at);}else closeActivityPhase(view,'done',detail,at);return;
    }
    if(event.type==='tool.started'){
      const name=String(event.name||'工具'),label=toolActivityLabel(name),verifying=view.verificationMode&&verificationTool(name);view.toolCalls+=1;
      if(!verifying&&!mutationTool(name)&&!verificationTool(name))view.verificationMode=false;
      const detail=event.detail?String(event.detail):'';const body=(verifying?'正在检查刚才的修改是否正确落盘、可读取或可运行。':'正在通过 '+product.mcpLabel+' 执行「'+label+'」。')+(detail?(String.fromCharCode(10)+detail):'');const phase=addActivityPhase(view,'tool:'+(event.callId||event.seq),(verifying?'验证结果 · ':'执行 · ')+label,body,verifying?'verify':'tool',verifying?'验证步骤已完成。':'操作已完成。',at);phase.toolName=name;phase.verifying=verifying;return;
    }
    if(event.type==='tool.finished'){
      const name=String(event.name||'工具'),label=toolActivityLabel(name),phase=view.phaseByKey.get('tool:'+(event.callId||event.seq));
      if(phase&&view.active!==phase){view.active=phase;phase.node.open=true;phase.node.classList.add('active');}
      if(event.ok===false){const detail=event.error?String(event.error).replace(/\s+/g,' ').slice(0,500):'工具返回失败。';closeActivityPhase(view,'error','「'+label+'」失败：'+detail,at);return;}
      const verifying=Boolean(phase?.verifying);closeActivityPhase(view,'done',verifying?'已完成「'+label+'」检查，'+product.agentLabel+' 会结合结果决定是否继续修正。':'「'+label+'」执行完成。',at);
      if(mutationTool(name))view.verificationMode=true;return;
    }
    if(event.type==='model.delta'&&event.text){
      view.verificationMode=false;if(view.active?.kind==='answer')return;addActivityPhase(view,'answer:'+event.seq,'整理回答','执行与检查结果已经收齐，正在整理成最终答复。','answer','回答已生成。',at);return;
    }
    if(event.type==='run.failed'){
      closeActivityPhase(view,'error','本阶段未能正常完成。',at);const phase=addActivityPhase(view,'failed:'+event.seq,'运行失败',event.error||event.reason||'本轮运行没有正常完成。','error','',at);phase.node.open=false;phase.node.classList.remove('active');phase.node.classList.add('error');view.active=null;return;
    }
    if(event.type==='run.finished'){closeActivityPhase(view,'done',event.reason==='completed'?'本阶段已完成。':'本阶段已结束。',at);}
  }
  function renderRunActivity(activity,append=true){
    const run=activity?.run;if(!run)return null;const view=createRunActivity(run,append);for(const event of activity.events||[])applyActivityEvent(view,event);if(!(activity.events||[]).length&&['completed','failed','cancelled'].includes(run.status)){const phase=addActivityPhase(view,'archived',run.status==='completed'?'本轮工作已完成':run.status==='cancelled'?'本轮工作已停止':'本轮运行失败','详细活动已经过了短期保留窗口；Run 的最终状态与回答仍然保留。',run.status==='failed'?'error':'done');phase.node.open=false;phase.node.classList.remove('active');phase.node.classList.add(run.status==='failed'?'error':'done');view.active=null;}updateRunActivity(view,run);return view;
  }
  function renderMessage(message){ const d=document.createElement('div');d.className='message '+message.role; if(message.role==='assistant'){const w=document.createElement('div');w.className='who';w.textContent=product.name;d.appendChild(w);d.appendChild(renderMarkdown(message.content));}else d.textContent=message.content; els.messages.appendChild(d); }
  function renderConversation(result){state.runViews.clear();els.messages.replaceChildren();const activities=result.activities||{};(result.messages||[]).forEach(message=>{if(message.role==='assistant'&&message.runId&&activities[message.runId])renderRunActivity(activities[message.runId],true);renderMessage(message);});}
  function applyRunEvents(events,run,runId){
    const view=createRunActivity(run,true);
    for(const event of events||[])applyActivityEvent(view,event);
    updateRunActivity(view,run);
    for(const event of events||[]){
      if(event.type==='model.delta'&&event.text){let draft=document.getElementById('streamingAnswer');if(!draft){draft=document.createElement('div');draft.id='streamingAnswer';draft.className='message assistant';const who=document.createElement('div');who.className='who';who.textContent=product.name;const body=document.createElement('div');body.className='streaming-body';body.dataset.raw='';draft.append(who,body);els.messages.appendChild(draft);}const body=draft.querySelector('.streaming-body');if(body){const raw=(body.dataset.raw||'')+(event.text||'');body.dataset.raw=raw;body.replaceChildren(renderMarkdown(raw));}}
    }
    els.content.scrollTop=els.content.scrollHeight;
  }
  function friendlyRunError(run){const detail=String(run?.error||run?.stopReason||'本轮运行失败');const lower=detail.toLowerCase();if(lower.includes('not available in your region'))return '当前模型在服务所在区域不可用，请切换模型后重试。';if(lower.includes('free quota exhausted')||lower.includes('managed model quota'))return '今天的 '+product.agentLabel+' 免费额度已经用完。你可以明天继续，或者添加自己的 Provider（BYOK）。';if(lower.includes('rate limit')||lower.includes('http 429'))return '模型服务暂时限流，请稍后重试或切换模型。';if((lower.includes('insufficient')&&lower.includes('credit'))||lower.includes('http 402'))return '模型服务余额不足，请检查 Provider 余额或切换模型。';if(lower.includes('unauthorized')||lower.includes('invalid api key')||lower.includes('http 401'))return '模型服务鉴权失败，请检查对应 Provider 的 API Key。';if(lower.includes('output-token budget')||lower.includes('max-output-tokens'))return '这轮任务生成量超过当前运行预算，已安全停止；可以直接继续让 '+product.agentLabel+' 接着完成。';if(lower.includes('max-duration')||lower.includes('duration budget'))return '这轮任务达到最长运行时间，已安全停止；可以直接继续当前对话。';if(lower.includes('max-tool-calls')||lower.includes('tool-call budget'))return '这轮任务达到工具调用上限，已安全停止；可以直接继续当前对话。';if(lower.includes('max-input-tokens')||lower.includes('input-token budget'))return '这轮任务达到输入上下文预算，已安全停止；建议继续当前对话让 '+product.agentLabel+' 从已有结果接着完成。';if(lower.includes('aborted'))return '本轮被运行时提前中止。旧记录可能无法还原具体原因；重新运行后会显示准确的超时或预算原因。';return detail;}
  function setRunningUi(running){els.send.disabled=false;els.send.classList.toggle('stop-mode',running);els.send.textContent=running?'■':'↑';els.send.title=running?'停止':'发送';}
  let pollWake=null;
  function waitForPoll(ms){return new Promise(resolve=>{let done=false;const finish=()=>{if(done)return;done=true;clearTimeout(timer);if(pollWake===finish)pollWake=null;resolve();};const timer=setTimeout(finish,ms);pollWake=finish;});}
  function wakeRunPoll(){const wake=pollWake;if(wake)wake();}
  function showWelcome(){state.activeChat=null;forgetLastChat();els.goal.value='';els.welcome.style.display='grid';els.messages.style.display='none';renderHistory();}
  async function openChat(chat){
    state.activeChat=chat;try{localStorage.setItem(lastChatKey,chat.brainSessionId);}catch{} els.welcome.style.display='none'; els.messages.style.display='grid'; els.messages.replaceChildren();renderGoals(chat.goalId||'');renderHistory();
    try{
      const result=await api('api/chats/'+encodeURIComponent(chat.brainSessionId)+'/messages');renderConversation(result);els.content.scrollTop=els.content.scrollHeight;
      const active=await api('api/chats/'+encodeURIComponent(chat.brainSessionId)+'/active-run');
      if(active.run){state.running=active.run.id;setRunningUi(true);createRunActivity(active.run,true);void pollRun(chat,active.run.id);}
    }catch(e){toast(e.message);}
    if(innerWidth<760) els.sidebar.classList.remove('open');
  }

  let oauthStarting=false;
  async function startOAuth(){
    if(oauthStarting)return; oauthStarting=true;
    try{
      const result=await api('api/oauth/start',{method:'POST',body:'{}'});
      if(result.authorized){oauthStarting=false;await bootstrap();return;}
      if(!result.authorizationUrl)throw new Error('没有收到 OAuth 授权地址');
      window.location.replace(result.authorizationUrl);
    }catch(e){oauthStarting=false;showSetup('连接 '+product.mcpLabel+' 失败',product.name+' 没能完成 OAuth 连接。',[{label:'重试',onclick:startOAuth},{label:'返回',href:product.returnUrl||'/',secondary:true}],e.message);}
  }

  async function bootstrap(){
    try{
      const b=await api('api/bootstrap'); state.boot=b; state.csrf=b.csrf||''; state.providers=b.providers||[]; state.chats=b.chats||[]; setWorkspaceReady(b.mcp?.status==='ready');
      if(!state.providers.length){showSetup('先选择一个模型来源',product.name+' 已经可以运行，但还没有配置可用的模型 Provider。',[{label:'配置 API Key',href:product.providerSettingsUrl||'/app/secrets'}],'原始 API Key 只保存到安全凭据层，不进入 Agent Runtime 或 MCP。');return;}
      if(b.mcp?.status!=='ready'){
        if(product.id==='agentroom'||b.mcp?.status==='relaunch_required'){
          const authUrl=product.authLaunchUrl||(product.id==='agentroom'?'/app/agentroom-ai':'/app/connect');
        try{window.top.location.href=authUrl;}catch{location.href=authUrl;}
          return;
        }
        showSetup('正在连接 '+product.mcpLabel,product.name+' 正在通过标准 OAuth 建立连接。',[],b.mcp?.lastError||'');void startOAuth();return;
      }
      hideSetup();
      if(features.goals) await loadGoals(''); else {state.goals=[];els.goal.value='';}
      renderHistory();
      if(features.files) void loadWorkspaceFiles(state.workspacePath);
      const ui=readModelUi();els.modelView.value=ui.modelView||'common';els.modelSearch.value=ui.modelSearch||'';const provider=ui.provider&&providerById(ui.provider)?ui.provider:(state.providers[0]?.id||'');await setupSelectors(provider,ui.model||providerById(provider)?.defaultModel,'');saveModelUi();
      let lastChatId='';try{lastChatId=localStorage.getItem(lastChatKey)||'';}catch{}const lastChat=state.chats.find(c=>c.brainSessionId===lastChatId);
      if(lastChat){await openChat(lastChat);}else{els.welcome.style.display='grid';els.messages.style.display='none';renderHistory();}
    }catch(e){showSetup(product.name+' 暂时不可用','AI Glue 服务没有完成启动，或者 Brain Service 无法访问。',[{label:'重试',onclick:bootstrap},{label:'返回',href:product.returnUrl||'/',secondary:true}],e.message);}
  }

  async function createChatIfNeeded(){
    const provider=els.provider.value, model=els.model.value, goalId=els.goal.value;
    if(state.activeChat && (state.activeChat.goalId||'')===goalId) return state.activeChat;
    const result=await api('api/chats',{method:'POST',body:JSON.stringify({provider,model,...(goalId?{goalId}:{})})});
    state.activeChat=result.chat;state.chats=[result.chat,...state.chats.filter(c=>c.brainSessionId!==result.chat.brainSessionId)];try{localStorage.setItem(lastChatKey,result.chat.brainSessionId);}catch{}renderHistory(); return result.chat;
  }

  async function refreshMessages(chat){
    const result=await api('api/chats/'+encodeURIComponent(chat.brainSessionId)+'/messages');renderConversation(result);els.content.scrollTop=els.content.scrollHeight;
  }

  async function pollRun(chat,runId){
    if(state.polling===runId)return;state.polling=runId;let after=0;
    try{
      while(state.running===runId){
        const result=await api('api/chats/'+encodeURIComponent(chat.brainSessionId)+'/runs/'+encodeURIComponent(runId)+'/events?after='+after); const run=result.run;
        applyRunEvents(result.events||[],run,runId);after=Number(result.nextSeq||after);
        if(['completed','failed','cancelled'].includes(run.status)){
          state.running=null;setRunningUi(false);await refreshMessages(chat);
          const updated=state.chats.find(c=>c.brainSessionId===chat.brainSessionId); if(updated){updated.title=result.chatTitle||updated.title;if(run.model)updated.model=run.model;} const list=await api('api/chats');state.chats=list.chats||state.chats;state.activeChat=state.chats.find(c=>c.brainSessionId===chat.brainSessionId)||chat;renderHistory();
          if(features.files)void loadWorkspaceFiles(state.workspacePath);
          if(run.status==='failed') toast(friendlyRunError(run)); return;
        }
        await waitForPoll(320);
      }
    }catch(e){if(state.running===runId){toast('运行状态同步失败，正在尝试恢复…');state.polling=null;setTimeout(()=>{if(state.running===runId)void pollRun(chat,runId);},800);}}
    finally{if(state.polling===runId)state.polling=null;}
  }

  async function send(){
    const message=els.prompt.value.trim(); if(!message||state.running)return;
    try{
      const chat=await createChatIfNeeded(); els.welcome.style.display='none';els.messages.style.display='grid'; await refreshMessages(chat);
      const optimistic={role:'user',content:message};renderMessage(optimistic);els.content.scrollTop=els.content.scrollHeight;
      els.prompt.value='';setRunningUi(true);
      const payload={message,provider:els.provider.value,model:els.model.value};
      const result=await api('api/chats/'+encodeURIComponent(chat.brainSessionId)+'/turns',{method:'POST',body:JSON.stringify(payload)});chat.provider=els.provider.value;chat.model=els.model.value;state.running=result.run.id;createRunActivity(result.run,true);await pollRun(chat,result.run.id);
    }catch(e){state.running=null;state.polling=null;setRunningUi(false);toast(e.message);}
  }

  async function stopRun(){if(!state.running||!state.activeChat)return;try{await api('api/chats/'+encodeURIComponent(state.activeChat.brainSessionId)+'/runs/'+encodeURIComponent(state.running)+'/cancel',{method:'POST',body:'{}'});}catch(e){toast(e.message);}}
  $('send').onclick=()=>state.running?stopRun():send();
  $('newChat').onclick=showWelcome;
  $('chatSearchToggle').onclick=()=>{els.chatSearchWrap.classList.toggle('open');if(els.chatSearchWrap.classList.contains('open')){els.chatSearch.focus();els.chatSearch.select();}else{els.chatSearch.value='';state.chatSearch='';renderHistory();}};
  els.chatSearch.oninput=()=>{state.chatSearch=els.chatSearch.value;renderHistory();};
  document.addEventListener('click',event=>{if(!event.target.closest?.('.chat-menu')&&!event.target.closest?.('.chat-more'))closeChatMenus();});
  $('mobileMenu').onclick=()=>els.sidebar.classList.toggle('open');
  $('filesToggle').onclick=toggleFiles;
  $('refreshFiles').onclick=()=>loadWorkspaceFiles(state.workspacePath);
  $('downloadSelected').onclick=async()=>{try{await downloadWorkspaceArchive();}catch(e){toast(e.message);}};
  $('uploadFiles').onclick=()=>$('fileInput').click();
  $('fileInput').onchange=async event=>{try{await uploadWorkspaceFiles(event.target.files);}catch(e){toast(e.message);}finally{event.target.value='';}};
  ['dragenter','dragover'].forEach(name=>els.filePanel.addEventListener(name,event=>{event.preventDefault();event.stopPropagation();els.filePanel.classList.add('dragging');}));
  ['dragleave','drop'].forEach(name=>els.filePanel.addEventListener(name,event=>{event.preventDefault();event.stopPropagation();els.filePanel.classList.remove('dragging');}));
  els.filePanel.addEventListener('drop',async event=>{try{await uploadWorkspaceFiles(event.dataTransfer?.files);}catch(e){toast(e.message);}});
  $('closePreview').onclick=()=>els.filePreview.classList.remove('open');
  els.goal.onchange=()=>{};
  els.provider.onchange=()=>{if(els.provider.value==='__add_provider__'){const remembered=readModelUi().provider;els.provider.value=providerById(remembered)?remembered:(state.activeChat?.provider||state.providers[0]?.id||'');openProviderModal();return;}els.modelView.value='common';els.modelSearch.value='';populateModels(els.provider.value,providerById(els.provider.value)?.defaultModel,true).then(saveModelUi);};
  $('providerClose').onclick=closeProviderModal;
  els.providerModal.onclick=e=>{if(e.target===els.providerModal)closeProviderModal();};
  window.addEventListener('message',e=>{
    if(!e.data||(e.origin!==location.origin&&e.origin!==providerSetupOrigin))return;
    if(e.data.type==='luna-provider-setup-cancel')closeProviderModal();
    if(e.data.type==='luna-provider-setup-saved'){
      closeProviderModal();
      toast('Provider 已保存，正在刷新…');
      void bootstrap();
    }
  });
  els.model.onchange=saveModelUi;
  els.modelView.onchange=()=>{populateModels(els.provider.value,els.model.value,true).then(saveModelUi);};
  els.modelSearch.oninput=()=>{populateModels(els.provider.value,els.model.value,true).then(saveModelUi);};
  els.prompt.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)wakeRunPoll();});
  window.addEventListener('focus',wakeRunPoll);
  window.addEventListener('pageshow',wakeRunPoll);
  document.querySelectorAll('.suggestion').forEach(b=>b.onclick=()=>{els.prompt.value=b.textContent||'';els.prompt.focus();});
  bootstrap();
})();
</script>
</body></html>`;

function htmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const embeddedShellCss = String.raw`
body.brain-embedded .app{grid-template-columns:minmax(0,1fr)}
body.brain-embedded .sidebar,
body.brain-embedded .file-panel,
body.brain-embedded .files-toggle,
body.brain-embedded .workspace-state,
body.brain-embedded .back,
body.brain-embedded .mobile-menu,
body.brain-embedded #goalSelect{display:none!important}
body.brain-embedded .topbar{height:52px;padding:7px 10px;background:#fff}
body.brain-embedded .model-controls{width:100%;min-width:0}
body.brain-embedded .model-controls .select{min-width:0}
body.brain-embedded #providerSelect{max-width:150px}
body.brain-embedded #modelView,
body.brain-embedded #modelSearch{display:none}
body.brain-embedded #modelSelect{max-width:none;flex:1}
body.brain-embedded .content{background:#fff}
body.brain-embedded .welcome{padding:28px 18px 130px}
body.brain-embedded .welcome h1{font-size:30px}
body.brain-embedded .messages{width:min(720px,calc(100% - 24px));padding-top:22px}
body.brain-embedded .composer-wrap{padding:12px 10px 14px}
body.brain-embedded .composer{border-radius:18px}
body.product-agentroom.brain-embedded{background:#f8fbff;color:#111827}
body.product-agentroom.brain-embedded .main{background:linear-gradient(180deg,#fff,#f8fbff)}
body.product-agentroom.brain-embedded .topbar{background:rgba(255,255,255,.96);border-bottom:1px solid #e8eef8}
body.product-agentroom.brain-embedded .select{background:#fff;border-color:#dce4ef;color:#334155;box-shadow:0 3px 12px rgba(30,48,84,.035)}
body.product-agentroom.brain-embedded .provider-add{background:#fff;border-color:#dce4ef;color:#5368ff}
body.product-agentroom.brain-embedded .content{background:transparent}
body.product-agentroom.brain-embedded .spark{background:linear-gradient(135deg,#5368ff,#8057f6);-webkit-background-clip:text;background-clip:text;color:transparent}
body.product-agentroom.brain-embedded .welcome h1{color:#172033}
body.product-agentroom.brain-embedded .welcome p{color:#64748b}
body.product-agentroom.brain-embedded .suggestion{border-color:#dce4ef;color:#536177;box-shadow:0 4px 14px rgba(30,48,84,.035)}
body.product-agentroom.brain-embedded .suggestion:hover{background:#f8faff;border-color:#cbd8ee}
body.product-agentroom.brain-embedded .composer{border-color:#d9e3f3;box-shadow:0 12px 34px rgba(55,76,132,.10)}
body.product-agentroom.brain-embedded .send{background:linear-gradient(135deg,#5368ff,#8057f6)}
body.product-agentroom.brain-embedded .message.user{background:#eef3ff;color:#24324a}
body.product-agentroom.brain-embedded .setup-card{border-color:#dfe7f4;box-shadow:0 24px 70px rgba(39,55,105,.10)}
@media(max-width:760px){
  body.brain-embedded .topbar{display:flex}
  body.brain-embedded .select{max-width:none}
}
`;

export function renderBrainPortalPage(profile: BrainPortalProductProfile): string {
  const safeName = htmlEscape(profile.name);
  const safeReturnUrl = htmlEscape(profile.returnUrl);
  const suggestions = profile.suggestions
    .slice(0, 6)
    .map((item) => `<button class="suggestion">${htmlEscape(item)}</button>`)
    .join("");
  const publicProfile = {
    id: profile.id,
    name: profile.name,
    agentLabel: profile.agentLabel,
    uiMode: profile.uiMode,
    mcpLabel: profile.mcpLabel,
    returnUrl: profile.returnUrl,
    providerSettingsUrl: profile.providerSettingsUrl,
    providerQuickUrl: profile.providerQuickUrl,
    features: profile.features,
    welcomeTitle: profile.welcomeTitle,
    welcomeText: profile.welcomeText,
  };
  const serialized = JSON.stringify(publicProfile).replaceAll("<", "\\u003c");
  let page = brainPortalPage
    .replace("<title>Luna Brain</title>", `<title>${safeName}</title>`)
    .replace("<body>", `<body class="brain-${profile.uiMode} product-${htmlEscape(profile.id)}">`)
    .replace('<div class="mark">L</div>', `<div class="mark">${profile.id === "agentroom" ? "A" : "L"}</div>`)
    .replace('<div class="brand">Luna Brain</div>', `<div class="brand">${safeName}</div>`)
    .replace('placeholder="告诉 Luna Brain 你想完成什么…"', `placeholder="告诉 ${htmlEscape(profile.agentLabel)} 你想完成什么…"`)
    .replace('<a href="/app/connect">← 返回 Luna Cloud</a>', `<a href="${safeReturnUrl}">← 返回</a>`)
    .replace('<a class="back" href="/app">返回 Workspace</a>', `<a class="back" href="${safeReturnUrl}">返回</a>`)
    .replace("<h1>我能帮你做什么？</h1>", `<h1>${htmlEscape(profile.welcomeTitle)}</h1>`)
    .replace(
      "<p>这是你的 Luna Brain。它会使用当前 Workspace、长期状态和已授权的工具完成工作；新开对话不会删除你的项目、Goal 或 Memory。</p>",
      `<p>${htmlEscape(profile.welcomeText)}</p>`,
    )
    .replace(
      '<div class="suggestions"><button class="suggestion">看看我的 Workspace 最近做到哪里了</button><button class="suggestion">继续当前最重要的开发任务</button><button class="suggestion">帮我做一个网站并给我预览地址</button></div>',
      `<div class="suggestions">${suggestions}</div>`,
    )
    .replace("<script>\n(() => {", `<script>window.__BRAIN_PRODUCT__=${serialized};</script>\n<script>\n(() => {`);
  if (profile.uiMode === "embedded") {
    page = page.replace("</style>", `${embeddedShellCss}\n</style>`);
  }
  return page;
}
