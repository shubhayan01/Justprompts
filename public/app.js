// JustPrompt front-end — simple linear flow: scan → keywords → prompts → ranking.
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = { projects: [], project: null, health: null, selectedEngines: new Set() };

// ── Tabs — show one section at a time, auto-advance, no long scrolling ────────
const TAB_ORDER = ['website', 'keywords', 'ranks', 'prompts', 'google', 'chatgpt', 'results'];
function showTab(name) {
  if (!TAB_ORDER.includes(name)) return;
  $$('#tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tabpanel').forEach((p) => p.classList.toggle('active', p.dataset.tab === name));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function currentTab() { return $('#tabs .tab.active')?.dataset.tab || 'website'; }
// The four DataForSEO AI-Optimization segments shown on the Suggestion tab.
const SUGGEST_SEGMENTS = ['chat_gpt', 'gemini', 'claude', 'perplexity'];
const SEG_META = {
  chat_gpt: { label: 'ChatGPT', field: 'gptResults', btn: 'Ask ChatGPT' },
  gemini: { label: 'Gemini', field: 'geminiResults', btn: 'Ask Gemini' },
  claude: { label: 'Claude', field: 'claudeResults', btn: 'Ask Claude' },
  perplexity: { label: 'Perplexity', field: 'perplexityResults', btn: 'Ask Perplexity' },
};
// Inner sub-tabs (Google tab: AI Overview / Gemini).
function showSubtab(name) {
  $$('#googleSubtabs .subtab').forEach((t) => t.classList.toggle('active', t.dataset.subtab === name));
  $$('[data-tab="google"] .subpanel').forEach((p) => p.classList.toggle('active', p.dataset.subtab === name));
}
// Mark which tabs have data (green dot); does NOT change the active tab.
function updateStepper() {
  const p = state.project || {};
  const ready = {
    keywords: !!((p.keywords && p.keywords.length) || (p.rawKeywords && p.rawKeywords.length)),
    ranks: !!(p.rankResults && p.rankResults.keywords && p.rankResults.keywords.length),
    prompts: !!(p.prompts && p.prompts.length),
    results: !!(p.gptResults || p.geminiResults || p.claudeResults || p.perplexityResults),
    google: !!(p.aiovResults || p.geminiResults),
    chatgpt: !!p.gptResults,
  };
  $$('#tabs .tab').forEach((t) => {
    if (t.dataset.tab in ready) t.classList.toggle('ready', ready[t.dataset.tab]);
  });
}
// The furthest tab that has data — where to land when opening a project.
function furthestTab() {
  const p = state.project || {};
  if (p.gptResults || p.geminiResults || p.claudeResults || p.perplexityResults) return 'results';
  if (p.prompts && p.prompts.length) return 'prompts';
  if ((p.keywords && p.keywords.length) || (p.rawKeywords && p.rawKeywords.length)) return 'keywords';
  return 'website';
}

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'request failed');
  return data;
}

// ── API keys (saved in this browser, sent to the server) ──────────────────────
const KEY_FIELDS = ['groq', 'gemini', 'openrouter', 'openai', 'anthropic', 'perplexity'];

function readStoredKeys() {
  try { return JSON.parse(localStorage.getItem('jp_keys') || '{}'); } catch { return {}; }
}
function fillKeyInputs() {
  const stored = readStoredKeys();
  for (const f of KEY_FIELDS) { const el = $('#key_' + f); if (el) el.value = stored[f] || ''; }
}
async function pushStoredKeys() {
  const stored = readStoredKeys();
  if (Object.values(stored).some(Boolean)) {
    try { await api('/api/keys', { method: 'POST', body: JSON.stringify(stored) }); } catch { /* ignore */ }
  }
}
async function saveKeys() {
  const keys = {};
  for (const f of KEY_FIELDS) { const v = ($('#key_' + f)?.value || '').trim(); if (v) keys[f] = v; }
  try { localStorage.setItem('jp_keys', JSON.stringify(keys)); } catch {}
  $('#keysStatus').innerHTML = '<span class="spin"></span> saving…';
  try {
    await api('/api/keys', { method: 'POST', body: JSON.stringify(keys) });
    await loadHealth();
    $('#keysStatus').textContent = 'saved ✓';
  } catch (e) { $('#keysStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}
async function clearKeys() {
  try { localStorage.removeItem('jp_keys'); } catch {}
  for (const f of KEY_FIELDS) { const el = $('#key_' + f); if (el) el.value = ''; }
  try { await api('/api/keys', { method: 'POST', body: JSON.stringify(Object.fromEntries(KEY_FIELDS.map((f) => [f, '']))) }); } catch {}
  await loadHealth();
  $('#keysStatus').textContent = 'cleared';
}

// ── Demo data ─────────────────────────────────────────────────────────────────
async function loadDemo() {
  $('#demoBtn').disabled = true;
  $('#demoStatus').innerHTML = '<span class="spin"></span> building 8 weeks of demo data…';
  try {
    const { project } = await api('/api/demo', { method: 'POST', body: '{}' });
    $('#demoStatus').textContent = 'loaded ✓';
    await loadRecent();
    await openProject(project.id);
    closeSettings();
    showTab('results');
  } catch (e) { $('#demoStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
  $('#demoBtn').disabled = false;
}

// ── Ghost (headless browser) engine toggle ────────────────────────────────────
function ghostStored() { try { return localStorage.getItem('jp_ghost') === '1'; } catch { return false; } }
async function pushGhost(on) {
  try { await api('/api/ghost', { method: 'POST', body: JSON.stringify({ enabled: !!on }) }); } catch { /* ignore */ }
}
async function onGhostToggle() {
  const on = $('#ghostToggle').checked;
  try { localStorage.setItem('jp_ghost', on ? '1' : '0'); } catch {}
  $('#ghostHint').classList.toggle('hidden', !on);
  await pushGhost(on);
  await loadHealth();
}

// ── Keys / engines ───────────────────────────────────────────────────────────
async function loadHealth() {
  state.health = await api(`/api/health?preferFree=${$('#preferFree').checked}`);
  const h = state.health;
  // Compact header summary (keeps the top bar single-line so the PDF & Settings
  // buttons never get pushed off). Full per-engine detail lives in the tooltip.
  const enabled = h.engines.filter((e) => e.enabled).length;
  const live = h.engines.filter((e) => e.enabled && e.binding?.live).length;
  const tip = h.engines.map((e) => {
    const b = e.binding;
    const st = b ? `${b.free ? 'free' : 'paid'}${b.live ? ' · live' : ''}` : 'no key';
    return `${e.label}: ${st}`;
  }).join('\n');
  $('#engineStatus').innerHTML = `<span class="eng ${enabled ? 'on' : 'off'}" title="${esc(tip)}"><span class="dot"></span>${enabled}/${h.engines.length} engines${live ? ` · ${live} live-web` : ''}</span>`;
  if (!h.anyKey) {
    $('#keyHint').innerHTML = `<div class="hint"><b>Ranking needs one API key.</b> Scanning + keywords work without one. Add a <b>free</b> key in <button class="linkbtn" onclick="openSettings()">⚙️ Settings</button> — <a href="https://console.groq.com/keys" target="_blank">Groq</a> is the quickest. No restart needed.</div>`;
  } else {
    const live = h.engines.filter((e) => e.enabled && e.binding?.live).map((e) => e.label);
    const active = Object.entries(h.keys || {}).filter(([, v]) => v).map(([k, v]) => `${k.replace('_API_KEY', '').toLowerCase()} (${v})`);
    $('#keyHint').innerHTML = `<p class="muted small" style="margin-top:6px">Analysis: <b>${h.analysis ? esc(h.analysis.provider + '/' + h.analysis.model) : 'heuristics'}</b>${live.length ? ` · live-web: <b>${live.map(esc).join(', ')}</b>` : ''}${active.length ? ` · keys: ${active.map(esc).join(', ')}` : ''}</p>`;
  }
}

// ── Recent projects ────────────────────────────────────────────────────────────
async function loadRecent() {
  const { projects } = await api('/api/projects');
  state.projects = projects;
  if (!projects.length) { $('#recent').innerHTML = ''; return; }
  $('#recent').innerHTML = '<span class="muted small" style="width:100%">Recent:</span>' + projects.map((p) =>
    `<div class="proj ${state.project?.id === p.id ? 'active' : ''}" data-id="${p.id}"><b>${esc(p.brandName || p.name)}</b><small>${p.runs} runs · ${p.prompts} prompts</small></div>`).join('');
  $$('#recent .proj').forEach((el) => el.onclick = () => openProject(el.dataset.id));
}

async function openProject(id) {
  const { project } = await api(`/api/projects/${id}`);
  state.project = project;
  $('#siteUrl').value = project.brandDomain || '';
  $('#brandName').value = project.brandName || '';
  $('#brandAliases').value = (project.brandAliases || []).join(', ');
  renderCompetitors(project.competitors || []);
  if ((project.rawKeywords || []).length) { renderKeywords(); $('#kwCard').classList.remove('hidden'); }
  if ((project.prompts || []).length) { renderPrompts(); $('#promptCard').classList.remove('hidden'); }
  $('#rankKeywords').value = '';   // let loadRanks repopulate from this project
  $('#rankOut').innerHTML = '<p class="muted">No rank check yet. Set your keywords above and click <b>Check Google rankings</b>, or load demo data from <b>⚙️ Settings</b>.</p>';
  // Reset the AI tabs, then repopulate from this project.
  $('#aiovOut').innerHTML = '<p class="muted">No AI Overview check yet. Generate prompts first, then click <b>Fetch AI Overviews</b>.</p>';
  $('#geminiOut').innerHTML = '<p class="muted">No Gemini check yet. Generate prompts first, then click <b>Ask Gemini</b>.</p>';
  $('#gptOut').innerHTML = '<p class="muted">No ChatGPT check yet. Generate prompts first, then click <b>Ask ChatGPT</b>.</p>';
  // Clear the previous project's engine results so the comparison rebuilds cleanly.
  ['gptResults', 'geminiResults', 'claudeResults', 'perplexityResults'].forEach((f) => { state.project[f] = project[f] || null; });
  $('#compareOut').innerHTML = '<p class="muted">No comparison yet. Add competitors on the <b>Website</b> tab and prompts on the <b>Prompts</b> tab, then click <b>Run all 4 AI engines</b> — or load demo data from <b>⚙️ Settings</b>.</p>';
  loadRanks();
  loadAi();
  updateStepper();
  showTab(furthestTab());
  loadRecent();
}

// ── Competitors (advanced) ──────────────────────────────────────────────────────
function compRow(c = {}) {
  const div = document.createElement('div');
  div.className = 'comp-row';
  div.innerHTML = `<input type="text" class="c-name" placeholder="Name" value="${esc(c.name || '')}">
    <input type="text" class="c-domain" placeholder="competitor.com" value="${esc(c.domain || '')}">
    <button class="btn-x small">✕</button>`;
  div.querySelector('button').onclick = () => div.remove();
  return div;
}
function renderCompetitors(list) {
  const c = $('#competitors'); c.innerHTML = '';
  // Show at least 2 competitor rows ready to fill (pad blanks when fewer).
  const rows = (list && list.length) ? list.slice() : [];
  while (rows.length < 2) rows.push({});
  rows.forEach((x) => c.appendChild(compRow(x)));
}
function readAdvanced() {
  const competitors = $$('#competitors .comp-row').map((r) => ({
    name: r.querySelector('.c-name').value.trim(), domain: r.querySelector('.c-domain').value.trim(),
  })).filter((c) => c.name || c.domain);
  return {
    brandName: $('#brandName').value.trim(),
    brandAliases: $('#brandAliases').value,
    competitors,
    preferFree: $('#preferFree').checked,
  };
}

// ── STEP 1: scan whole site ──────────────────────────────────────────────────
async function ensureProject(url) {
  const dom = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const adv = readAdvanced();
  // Reuse a project for the same domain, else create.
  let proj = state.project;
  if (!proj || dom(proj.brandDomain) !== dom(url)) {
    proj = state.projects.find((p) => dom(p.brandDomain) === dom(url) && dom(url));
    if (proj) { proj = (await api(`/api/projects/${proj.id}`)).project; }
  }
  if (proj) {
    const { project } = await api(`/api/projects/${proj.id}`, { method: 'PATCH', body: JSON.stringify({ brandDomain: url, ...adv }) });
    state.project = project;
  } else {
    const { project } = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: dom(url) || 'site', brandDomain: url, ...adv }) });
    state.project = project;
  }
  return state.project;
}

async function scan() {
  const url = $('#siteUrl').value.trim();
  if (!url) { $('#scanStatus').innerHTML = '<span class="no">Enter a website URL.</span>'; return; }
  $('#scanBtn').disabled = true;
  $('#scanStatus').innerHTML = '<span class="spin"></span> preparing…';
  $('#scanOut').innerHTML = '';
  try {
    const project = await ensureProject(url);
    const max = +$('#maxPages').value || 150;
    const es = new EventSource(`/api/projects/${project.id}/scan?url=${encodeURIComponent(url)}&max=${max}`);
    es.addEventListener('start', (ev) => {
      const d = JSON.parse(ev.data);
      $('#scanStatus').innerHTML = `<span class="spin"></span> crawling ${esc(d.startUrl)} …`;
    });
    es.addEventListener('progress', (ev) => {
      const d = JSON.parse(ev.data);
      $('#scanStatus').innerHTML = d.phase
        ? `<span class="spin"></span> ${esc(d.phase)}`
        : `<span class="spin"></span> crawled ${d.crawled} pages (${d.queued} queued, max ${d.max})…`;
    });
    es.addEventListener('done', (ev) => {
      const d = JSON.parse(ev.data); es.close(); $('#scanBtn').disabled = false;
      state.project.keywords = d.source === 'llm' ? d.keywords : [];
      state.project.rawKeywords = d.rawKeywords || [];
      state.project.themes = d.themes || [];
      state.project.pages = d.pages;
      const srcNote = d.source === 'llm' ? `${d.counts.keywords} keywords` : `${d.counts.keywords} raw terms (add a key for clean AI keywords)`;
      $('#scanStatus').textContent = `✓ ${d.counts.ok}/${d.counts.total} pages · ${srcNote}` + (d.error ? ` · ${d.error}` : '');
      $('#scanOut').innerHTML = renderPageList(d.pages);
      renderKeywords();
      updateStepper();
      showTab('keywords');
      loadRecent();
    });
    es.addEventListener('error', (ev) => {
      es.close(); $('#scanBtn').disabled = false;
      let msg = 'scan failed'; try { msg = JSON.parse(ev.data).error; } catch {}
      $('#scanStatus').innerHTML = `<span class="no">${esc(msg)}</span>`;
    });
  } catch (e) { $('#scanBtn').disabled = false; $('#scanStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}

function renderPageList(pages) {
  const bad = pages.filter((p) => !p.ok);
  return `<details style="margin-top:10px"><summary class="small" style="cursor:pointer;color:var(--ink-soft)">${pages.length} pages crawled${bad.length ? ` (${bad.length} failed)` : ''}</summary>
    <div style="max-height:220px;overflow:auto;margin-top:6px"><table>${pages.map((p) => `<tr><td>${esc(p.title || p.url)}<br><span class="muted small">${esc(p.url)}</span></td><td>${p.ok ? '<span class="chk">✓</span>' : `<span class="no">${esc(p.error)}</span>`}</td></tr>`).join('')}</table></div></details>`;
}

// ── STEP 2: keywords (show ALL) ───────────────────────────────────────────────
function renderKeywords() {
  const p = state.project;
  const clean = p.keywords && p.keywords.length ? p.keywords : null;
  const raw = p.rawKeywords || [];
  const list = clean || raw.map((k) => ({ phrase: k.phrase }));
  $('#kwCount').textContent = `(${list.length}${clean ? ', AI-extracted' : ' raw'})`;

  let html = '';
  if (clean && p.themes?.length) {
    // Group by theme when available.
    html += p.themes.map((t) => `<div style="margin-bottom:8px"><b class="small">${esc(t.name)}</b><br>${(t.keywords || []).map((k) => `<span class="kw">${esc(k)}</span>`).join('')}</div>`).join('');
    const themed = new Set(p.themes.flatMap((t) => (t.keywords || []).map((x) => x.toLowerCase())));
    const rest = list.filter((k) => !themed.has(k.phrase.toLowerCase()));
    if (rest.length) html += `<div><b class="small">Other</b><br>${rest.map((k) => `<span class="kw">${esc(k.phrase)}${k.intent ? ` <span class="i">${esc(k.intent)}</span>` : ''}</span>`).join('')}</div>`;
  } else {
    html += list.map((k) => `<span class="kw">${esc(k.phrase)}${k.intent ? ` <span class="i">${esc(k.intent)}</span>` : ''}</span>`).join('') || '<span class="muted">No keywords found.</span>';
  }
  // Raw extracted terms as an optional dig-in (only when we have clean ones too).
  if (clean && raw.length) {
    html += `<details style="margin-top:10px"><summary class="small" style="cursor:pointer;color:var(--ink-soft)">Show ${raw.length} raw extracted terms</summary>
      <div style="margin-top:6px">${raw.map((k) => `<span class="kw">${esc(k.phrase)}${k.pages > 1 ? ` <span class="i">${k.pages}p</span>` : ''}</span>`).join('')}</div></details>`;
  }
  $('#kwOut').innerHTML = html;
}

async function refineKeywords() {
  $('#refineBtn').disabled = true; $('#kwStatus').innerHTML = '<span class="spin"></span> refining…';
  try {
    const out = await api(`/api/projects/${state.project.id}/keywords/refine`, { method: 'POST', body: '{}' });
    state.project.keywords = out.keywords; state.project.themes = out.themes;
    renderKeywords();
    $('#kwStatus').textContent = `${out.keywords.length} keywords (${out.source})` + (out.error ? ` — ${out.error}` : '');
  } catch (e) { $('#kwStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
  $('#refineBtn').disabled = false;
}

function copyKeywords() {
  const kws = (state.project.keywords?.length ? state.project.keywords : state.project.rawKeywords || []).map((k) => k.phrase);
  navigator.clipboard.writeText(kws.join('\n')).then(() => { $('#kwStatus').textContent = 'copied'; });
}

// ── STEP 3: prompts (auto-saved; add many, save once) ──────────────────────────
let _autosaveTimer = null;
function scheduleAutosave() {
  clearTimeout(_autosaveTimer);
  $('#promptStatus').innerHTML = '<span class="muted">editing…</span>';
  _autosaveTimer = setTimeout(() => { savePrompts({ silent: true }).catch(() => {}); }, 900);
}
function updatePromptCount() {
  const n = (state.project?.prompts || []).filter((p) => (p.text || '').trim()).length;
  const badge = $('#promptCountBadge');
  if (badge) badge.textContent = n ? `${n}` : '';
  // Cost estimate: each prompt is asked to all 4 AI engines on the Suggestion tab.
  const engines = 4;
  const cost = (n * engines * EST_COST_PER_CALL);
  const hint = $('#promptCostHint');
  if (hint) {
    hint.innerHTML = n
      ? `<b>${n} prompt${n === 1 ? '' : 's'}</b> × <b>${engines} AI engines</b> = <b>${n * engines}</b> AI answers per full run · estimated <b>≈ $${cost.toFixed(2)}</b> <span class="muted">(DataForSEO $0.0006/call + each model's token charge; premium models cost more — exact spend shows after each run)</span>.`
      : 'Add prompts below — the running total and estimated cost to ask all 4 AI engines will show here.';
  }
  const rc = $('#runAllCost');
  if (rc) rc.textContent = n ? `${n} prompts × 4 engines ≈ $${cost.toFixed(2)}` : '';
}

function renderPrompts() {
  const list = state.project.prompts || [];
  $('#promptOut').innerHTML = list.length
    ? list.map((pr, i) => `<div class="prompt-item" data-i="${i}">
        <div class="txt"><input type="text" value="${esc(pr.text)}" data-field="text" placeholder="Type a question buyers ask AI…" style="border:none;background:transparent;padding:4px 0;width:100%">
          <div class="meta"><span class="pill">${esc(pr.intent)}</span> ${pr.keyword ? '· ' + esc(pr.keyword) : ''}</div></div>
        <button class="btn-x small" data-del="${i}" title="Remove">✕</button></div>`).join('')
    : '<span class="muted">No prompts yet. Click <b>+ Add prompt</b> to write your own, or <b>Regenerate</b> to mine them from your site.</span>';
  $$('#promptOut [data-del]').forEach((b) => b.onclick = () => {
    state.project.prompts.splice(+b.dataset.del, 1);
    renderPrompts(); updateStepper(); scheduleAutosave();
  });
  $$('#promptOut input[data-field="text"]').forEach((inp) => {
    inp.oninput = () => {
      const i = +inp.closest('.prompt-item').dataset.i;
      if (state.project.prompts[i]) state.project.prompts[i].text = inp.value;
      updatePromptCount(); scheduleAutosave();
    };
  });
  updatePromptCount();
}

async function genPrompts() {
  $('#genPromptsBtn').disabled = true; $('#suggestBtn').disabled = true;
  $('#promptStatus').innerHTML = '<span class="spin"></span> generating…';
  try {
    const count = +$('#promptCount').value || 15;
    const out = await api(`/api/projects/${state.project.id}/prompts/generate`, { method: 'POST', body: JSON.stringify({ count }) });
    state.project.prompts = out.prompts;
    renderPrompts();
    updateStepper();
    $('#promptStatus').textContent = `${out.prompts.length} prompts (${out.source})` + (out.error ? ` — ${out.error}` : '');
    showTab('prompts');
  } catch (e) { $('#promptStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
  $('#genPromptsBtn').disabled = false; $('#suggestBtn').disabled = false;
}

// Add a new blank prompt WITHOUT scrolling the page or losing your place.
function addPrompt() {
  if (!state.project) return;
  state.project.prompts = state.project.prompts || [];
  state.project.prompts.push({ id: 'p' + Date.now(), text: '', intent: 'commercial', keyword: '' });
  renderPrompts(); updateStepper();
  const inputs = $$('#promptOut input[data-field="text"]');
  inputs[inputs.length - 1]?.focus({ preventScroll: true });
}

// Persist the current prompt set. silent:true = background auto-save (no re-render,
// so it never steals focus or jumps the page while you keep adding/typing).
async function savePrompts({ silent = false } = {}) {
  if (!state.project) return;
  const prompts = (state.project.prompts || []).filter((p) => (p.text || '').trim());
  const out = await api(`/api/projects/${state.project.id}/prompts`, { method: 'PUT', body: JSON.stringify({ prompts }) });
  updateStepper();
  if (silent) {
    $('#promptStatus').innerHTML = '<span class="ok-tick">✓ saved</span>';
  } else {
    state.project.prompts = out.prompts;
    renderPrompts();
    $('#promptStatus').innerHTML = `<span class="ok-tick">✓ saved ${out.prompts.length} prompt${out.prompts.length === 1 ? '' : 's'}</span>`;
  }
}

// ── Google keyword rank tracking (DataForSEO) ─────────────────────────────────
const rankState = { configured: false };

function renderDfsBanner(d) {
  rankState.configured = d.configured;
  aiState.configured = d.configured;
  const html = d.configured
    ? `<b>✓ DataForSEO connected</b> <span class="muted">(${esc(d.login || 'account')}, ${d.source})</span> — live checks ready.`
    : `<b>Connect DataForSEO to run live checks.</b> Add your login &amp; password in <button class="linkbtn" onclick="openSettings()">⚙️ Settings</button>. You can still preview with demo data.`;
  for (const id of ['#rankConnBar', '#dfsConnBar']) { const bar = $(id); if (bar) { bar.className = 'hint'; bar.innerHTML = html; } }
}

// Connection status without a project (runs on page load).
async function loadDfsStatus() {
  try { renderDfsBanner(await api('/api/dataforseo')); } catch { /* ignore */ }
}

async function loadRanks() {
  if (!state.project) return;
  try {
    const d = await api(`/api/projects/${state.project.id}/ranks`);
    renderDfsBanner(d);
    // Config.
    if (d.config?.location) $('#rankLocation').value = d.config.location;
    if (d.config?.language) $('#rankLanguage').value = d.config.language;
    // Tracked keyword list (textarea).
    const kws = d.trackedKeywords || [];
    if (kws.length && !$('#rankKeywords').value.trim()) $('#rankKeywords').value = kws.join('\n');
    updateRankKwCount();
    // Stored results.
    if (d.results) renderRanks(d.results, d.snapshots || []);
  } catch (e) { /* non-fatal */ }
  loadSemrush();
}

function updateRankKwCount() {
  const n = $('#rankKeywords').value.split('\n').map((s) => s.trim()).filter(Boolean).length;
  $('#rankKwCount').textContent = n ? `(${n} keyword${n === 1 ? '' : 's'} · from ~$${(n * RANK_COST_PER_KW).toFixed(2)}/check)` : '';
}

async function saveDfs() {
  const login = $('#dfs_login').value.trim();
  const password = $('#dfs_password').value.trim();
  if (!login || !password) { $('#dfsStatus').innerHTML = '<span class="no">Enter both login and password.</span>'; return; }
  $('#saveDfsBtn').disabled = true; $('#dfsStatus').innerHTML = '<span class="spin"></span> testing…';
  try {
    const d = await api('/api/dataforseo', { method: 'POST', body: JSON.stringify({ login, password }) });
    if (d.error) { $('#dfsStatus').innerHTML = `<span class="no">${esc(d.error)}</span>`; }
    else if (d.account?.ok) {
      const bal = d.account.balance != null ? ` · balance $${Number(d.account.balance).toFixed(2)}` : '';
      $('#dfsStatus').innerHTML = `<span class="chk">✓ connected${esc(bal)}</span>`;
      $('#dfs_password').value = '';
      await loadRanks();
    } else $('#dfsStatus').textContent = d.configured ? 'saved' : 'not configured';
  } catch (e) { $('#dfsStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
  $('#saveDfsBtn').disabled = false;
}

async function saveRankConfig() {
  if (!state.project) return;
  const keywords = $('#rankKeywords').value.split('\n').map((s) => s.trim()).filter(Boolean);
  const body = { keywords, location: $('#rankLocation').value, language: $('#rankLanguage').value };
  try {
    await api(`/api/projects/${state.project.id}/ranks/config`, { method: 'PUT', body: JSON.stringify(body) });
    $('#rankStatus').textContent = `saved ${keywords.length} keywords`;
  } catch (e) { $('#rankStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}

function checkGoogleRanks() {
  if (!state.project) { $('#rankStatus').innerHTML = '<span class="no">Scan a website first.</span>'; return; }
  if (!rankState.configured) { $('#rankStatus').innerHTML = '<span class="no">Connect DataForSEO first (⚙️ Settings).</span>'; openSettings(); return; }
  const keywords = $('#rankKeywords').value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!keywords.length) { $('#rankStatus').innerHTML = '<span class="no">Add at least one keyword.</span>'; return; }
  const loc = $('#rankLocation').value, lang = $('#rankLanguage').value;
  $('#rankGoBtn').disabled = true;
  $('#rankStatus').innerHTML = '<span class="spin"></span> starting…';
  // Persist the list/config first so a reload keeps it.
  saveRankConfig();
  const qs = `keywords=${encodeURIComponent(keywords.join('\n'))}&location=${encodeURIComponent(loc)}&language=${encodeURIComponent(lang)}`;
  const es = new EventSource(`/api/projects/${state.project.id}/ranks/track?${qs}`);
  es.addEventListener('start', (ev) => { const d = JSON.parse(ev.data); $('#rankStatus').innerHTML = `<span class="spin"></span> checking ${d.total} keywords on Google (${esc(d.location)})…`; });
  es.addEventListener('progress', (ev) => { const d = JSON.parse(ev.data); $('#rankStatus').innerHTML = `<span class="spin"></span> ${d.done}/${d.total} keywords checked…`; });
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data); es.close(); $('#rankGoBtn').disabled = false;
    const s = d.results.summary;
    $('#rankStatus').textContent = `done — ${s.found}/${s.tracked} ranking${d.results.cost ? ` · cost $${d.results.cost.toFixed(2)}` : ''}`;
    state.project.rankResults = d.results;
    renderRanks(d.results, d.snapshots || []);
    updateStepper();
  });
  es.addEventListener('error', (ev) => { es.close(); $('#rankGoBtn').disabled = false; let m = 'rank check failed'; try { m = JSON.parse(ev.data).error; } catch {} $('#rankStatus').innerHTML = `<span class="no">${esc(m)}</span>`; });
}

// ── Semrush (keyword data, organic rankings, competitor comparison) ───────────
const semState = { configured: false };

function renderSemBanner(d) {
  semState.configured = d.configured;
  const html = d.configured
    ? `<b>✓ Semrush connected</b> <span class="muted">(${esc(d.key || 'key')}, ${d.source})</span> — keyword data &amp; comparison ready.`
    : `<b>Connect Semrush for keyword data.</b> Add your API key in <button class="linkbtn" onclick="openSettings()">⚙️ Settings</button>.`;
  for (const id of ['#semConnBar', '#semConnBarModal']) { const bar = $(id); if (bar) { bar.className = 'hint'; bar.innerHTML = html; } }
}

async function loadSemStatus() {
  try { renderSemBanner(await api('/api/semrush')); } catch { /* ignore */ }
}

async function loadSemrush() {
  if (!state.project) return;
  try {
    const d = await api(`/api/projects/${state.project.id}/semrush`);
    renderSemBanner(d);
    renderSem(d);
  } catch { /* non-fatal */ }
}

async function saveSemrush() {
  const key = $('#sem_key').value.trim();
  if (!key) { $('#semStatus').innerHTML = '<span class="no">Paste your Semrush API key.</span>'; return; }
  $('#saveSemBtn').disabled = true; $('#semStatus').innerHTML = '<span class="spin"></span> testing…';
  try {
    const d = await api('/api/semrush', { method: 'POST', body: JSON.stringify({ key }) });
    if (d.account?.ok) { $('#semStatus').innerHTML = '<span class="chk">✓ connected</span>'; $('#sem_key').value = ''; renderSemBanner(d); }
    else $('#semStatus').innerHTML = `<span class="no">${esc(d.error || 'not configured')}</span>`;
  } catch (e) { $('#semStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
  $('#saveSemBtn').disabled = false;
}

function semGuard() {
  if (!state.project) { $('#semActStatus').innerHTML = '<span class="no">Scan a website first.</span>'; return false; }
  if (!semState.configured) { $('#semActStatus').innerHTML = '<span class="no">Connect Semrush first (⚙️ Settings).</span>'; openSettings(); return false; }
  return true;
}

async function semPost(path, body, label) {
  if (!semGuard()) return null;
  $('#semActStatus').innerHTML = `<span class="spin"></span> ${esc(label)}…`;
  try {
    const d = await api(`/api/projects/${state.project.id}/semrush/${path}`, { method: 'POST', body: JSON.stringify(body || {}) });
    $('#semActStatus').textContent = 'done';
    await loadSemrush();
    return d;
  } catch (e) { $('#semActStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; return null; }
}

const semEnrich = () => semPost('keywords', { related: true }, 'fetching keyword metrics');
const semRanks = () => semPost('ranks', {}, 'fetching organic rankings');
const semCompare = () => semPost('compare', {}, 'comparing domains');

const n0 = (v) => (v == null ? '—' : Number(v).toLocaleString());
const money = (v) => (v == null ? '—' : '$' + Number(v).toFixed(2));

function renderSem(d) {
  const box = $('#semOut');
  if (!box) return;
  let html = '';

  const kw = d.keywords;
  if (kw?.keywords?.length) {
    const rows = kw.keywords.filter((k) => !k.error).slice().sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1));
    html += `<div style="margin-bottom:16px"><b class="small">Keyword metrics</b> <span class="muted small">(${rows.length} · ${kw.country?.toUpperCase?.() || ''}${kw.estUnits ? ` · ~${kw.estUnits} units` : ''})</span>
      <table class="semtbl"><thead><tr><th>Keyword</th><th>Volume</th><th>Difficulty</th><th>CPC</th><th>Intent</th></tr></thead><tbody>
      ${rows.map((k) => `<tr><td>${esc(k.phrase)}</td><td>${n0(k.volume)}</td><td>${k.difficulty == null ? '—' : esc(String(k.difficulty))}</td><td>${money(k.cpc)}</td><td class="muted">${esc(k.intent || '—')}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  const rel = d.related;
  if (rel?.ideas?.length) {
    html += `<details style="margin-bottom:16px"><summary class="small" style="cursor:pointer"><b>Related keyword ideas</b> <span class="muted">(seed: ${esc(rel.seed || '')})</span></summary>
      <div style="margin-top:8px">${rel.ideas.map((k) => `<span class="kw">${esc(k.phrase)}${k.volume != null ? ` <span class="i">${n0(k.volume)}/mo</span>` : ''}</span>`).join('')}</div></details>`;
  }

  const rk = d.ranks;
  if (rk?.rows?.length) {
    const rows = rk.rows.slice().sort((a, b) => (a.position ?? 999) - (b.position ?? 999)).slice(0, 100);
    html += `<div style="margin-bottom:16px"><b class="small">Your organic rankings</b> <span class="muted small">(${esc(rk.domain)} · ${rows.length} keywords)</span>
      <table class="semtbl"><thead><tr><th>#</th><th>Keyword</th><th>Volume</th><th>Traffic</th></tr></thead><tbody>
      ${rows.map((k) => `<tr><td><b>${k.position ?? '—'}</b></td><td>${esc(k.keyword)}</td><td>${n0(k.volume)}</td><td>${n0(k.traffic)}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  const cmp = d.compare;
  if (cmp?.rows?.length) {
    html += `<div style="margin-bottom:8px"><b class="small">Brand vs competitors</b> <span class="muted small">(${cmp.country?.toUpperCase?.() || ''} · organic visibility)</span>
      <table class="semtbl"><thead><tr><th>Domain</th><th>Rank</th><th>Keywords</th><th>Est. traffic</th></tr></thead><tbody>
      ${cmp.rows.map((r) => `<tr${r.isBrand ? ' style="font-weight:600;background:rgba(99,102,241,.08)"' : ''}><td>${esc(r.domain)}${r.isBrand ? ' <span class="i">you</span>' : ''}</td><td>${r.error ? '<span class="no">err</span>' : n0(r.rank)}</td><td>${n0(r.positions)}</td><td>${n0(r.traffic)}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  box.innerHTML = html || '<p class="muted">No Semrush data yet. Click <b>Enrich keywords</b>, <b>My organic rankings</b> or <b>Compare vs competitors</b> above.</p>';
}

function posCell(k) {
  if (k.position == null) return '<span class="muted">not in top 100</span>';
  let chg = '';
  if (k.change != null && k.change !== 0) {
    const up = k.change > 0;
    chg = ` <span class="delta ${up ? 'up' : 'down'}" style="margin-left:4px">${up ? '▲' : '▼'} ${Math.abs(k.change)}</span>`;
  } else if (k.change === 0) chg = ' <span class="delta flat">●</span>';
  else if (k.prevPosition == null) chg = ' <span class="muted small">new</span>';
  const cls = k.position <= 3 ? 'good' : k.position <= 10 ? '' : 'faint';
  return `<b class="rankpos ${cls}" style="font-variant-numeric:tabular-nums">#${k.position}</b>${chg}`;
}

function renderRanks(results, snapshots) {
  $('#rankCard').classList.remove('hidden');
  const s = results.summary;
  const snaps = snapshots || [];

  const tile = (l, v, spark, sub) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="foot">${spark || ''}<span class="sub">${sub || ''}</span></div></div>`;
  const avgH = snaps.map((x) => x.avgPosition).filter((x) => typeof x === 'number');
  const visH = snaps.map((x) => x.visibility).filter((x) => typeof x === 'number');
  const t10H = snaps.map((x) => x.top10).filter((x) => typeof x === 'number');
  const kpis = `<div class="kpis">
    ${tile('Avg. position', s.avgPosition ?? '—', sparkline(avgH.length > 1 ? avgH : [], 'var(--s1)'), s.avgPosition ? 'when you rank (lower = better)' : 'not ranking yet')}
    ${tile('Visibility', s.visibility + '%', sparkline(visH, 'var(--s2)'), 'click-weighted share')}
    ${tile('Top 3', s.top3, '', `of ${s.tracked} keywords`)}
    ${tile('Top 10', s.top10, sparkline(t10H, 'var(--s3)'), 'first page of Google')}
    ${tile('Ranking', `${s.found}/${s.tracked}`, '', `${s.improved}↑ ${s.declined}↓ since last`)}
  </div>`;

  // Trend line over snapshots: Top-10 count + visibility.
  let trend = '';
  if (snaps.length > 1) {
    const labels = snaps.map((x) => fmtDate(x.ts));
    const series = [
      { name: 'Keywords in top 10', color: 'var(--s1)', values: snaps.map((x) => x.top10 || 0) },
      { name: 'Keywords in top 3', color: 'var(--s2)', values: snaps.map((x) => x.top3 || 0) },
    ];
    trend = `<div class="viz"><h3>Ranking progress over time</h3>
      <p class="cap"><b>How to read:</b> how many of your tracked keywords sit on Google's first page (top 10) and in the top 3 across each check. Higher is better.</p>
      ${legend(series.map((x) => ({ label: x.name, color: x.color, line: true })))}
      <div class="chartbox">${lineChartCount(series, labels)}</div></div>`;
  } else {
    trend = `<div class="viz"><h3>Ranking progress over time</h3><p class="cap">Run the check again (or on a schedule) to build a trend line — each check adds a point.</p></div>`;
  }

  // Position distribution.
  const buckets = [
    { label: '#1–3', n: s.top3, color: 'var(--good)' },
    { label: '#4–10', n: s.top10 - s.top3, color: 'var(--s1)' },
    { label: '#11–20', n: s.top20 - s.top10, color: 'var(--s3)' },
    { label: '#21–100', n: s.found - s.top20, color: 'var(--neutralbar)' },
    { label: 'Not ranking', n: s.tracked - s.found, color: 'var(--surface-3)' },
  ];
  const bmax = Math.max(...buckets.map((b) => b.n), 1);
  const dist = `<div class="viz"><h3>Where your keywords rank</h3>
    <p class="cap"><b>How to read:</b> how your ${s.tracked} tracked keywords spread across Google positions.</p>
    <div class="hbars">${buckets.map((b) => hbar(b.label, b.n, bmax, { color: b.color, val: b.n })).join('')}</div></div>`;

  // Keyword table (sorted: ranking first by position, then not-ranking).
  const rows = [...results.keywords].sort((a, b) => {
    if (a.position == null && b.position == null) return 0;
    if (a.position == null) return 1;
    if (b.position == null) return -1;
    return a.position - b.position;
  });
  const table = `<div class="viz"><h3>Keyword positions <span class="muted" style="font-weight:500">· ${esc(results.location)}, ${esc(results.language)}</span></h3>
    <div style="max-height:460px;overflow:auto"><table class="ranktable">
      <tr><th>Keyword</th><th>Position</th><th>Ranking URL</th><th>Top competitor</th></tr>
      ${rows.map((k) => `<tr>
        <td><b>${esc(k.keyword)}</b>${(k.features || []).includes('ai_overview') ? ' <span class="pill" title="An AI Overview appears on this SERP">AI</span>' : ''}</td>
        <td>${posCell(k)}</td>
        <td>${rankUrlCell(k)}</td>
        <td>${k.topCompetitor ? `${esc(k.topCompetitor.name)} <span class="muted">#${k.topCompetitor.position}</span>` : '<span class="muted">—</span>'}</td>
      </tr>`).join('')}
    </table></div>
    <p class="muted small" style="margin-top:6px">Checked ${fmtDate(results.ts)} · organic positions (ads &amp; snippets excluded).</p></div>`;

  $('#rankOut').innerHTML = kpis + trend + dist + table;
}

function rankUrlCell(k) {
  if (!k.found) return '<span class="muted small">—</span>';
  // A real, clickable URL when available; otherwise the readable breadcrumb path.
  if (k.url && !/google\.com\/goto/.test(k.url)) return `<a href="${esc(k.url)}" target="_blank" rel="noopener" class="small">${esc(prettyUrl(k.url))}</a>`;
  if (k.displayUrl) return `<span class="small" style="color:var(--ink-soft)">${esc(k.displayUrl.slice(0, 52))}</span>`;
  return '<span class="muted small">—</span>';
}

function prettyUrl(u) {
  try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, '').slice(0, 48); } catch { return (u || '').slice(0, 48); }
}

// Count-based line chart (integer y-axis, no % suffix) — reuses the viz palette.
function lineChartCount(series, xLabels) {
  const W = 720, H = 240, L = 34, R = 16, T = 16, B = 30;
  const n = xLabels.length;
  const ymax = niceMax(Math.max(...series.flatMap((s) => s.values), 1));
  const px = (i) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const py = (v) => T + (1 - v / ymax) * (H - T - B);
  const ticks = [0, 0.5, 1].map((f) => Math.round(f * ymax));
  const grid = ticks.map((t) => `<line x1="${L}" y1="${py(t)}" x2="${W - R}" y2="${py(t)}" stroke="var(--grid)" stroke-width="1"/>
    <text x="${L - 6}" y="${py(t) + 3}" text-anchor="end" class="axis-txt">${t}</text>`).join('');
  const xlabIdx = n <= 2 ? xLabels.map((_, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];
  const xlabs = xlabIdx.map((i) => `<text x="${px(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" class="axis-txt">${esc(xLabels[i])}</text>`).join('');
  const lines = series.map((sObj) => {
    const pts = sObj.values.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(' ');
    const last = sObj.values.length - 1;
    return `<polyline fill="none" stroke="${sObj.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/>
      <circle cx="${px(last).toFixed(1)}" cy="${py(sObj.values[last]).toFixed(1)}" r="3.5" fill="${sObj.color}" stroke="var(--surface)" stroke-width="1.5"/>
      <text x="${(px(last) - 6).toFixed(1)}" y="${(py(sObj.values[last]) - 8).toFixed(1)}" text-anchor="end" style="fill:${sObj.color};font-size:12px;font-weight:700">${sObj.values[last]}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map((s) => s.name).join(' and '))} over time">
    ${grid}<line x1="${L}" y1="${py(0)}" x2="${W - R}" y2="${py(0)}" stroke="var(--axis)" stroke-width="1.5"/>${xlabs}${lines}</svg>`;
}

// ── Chart helpers (inline SVG, theme-aware, validated dataviz palette) ─────────
function niceMax(v) {
  const m = Math.max(v, 1);
  const mag = Math.pow(10, Math.floor(Math.log10(m)));
  return Math.max(Math.ceil(m / (mag / 2)) * (mag / 2), mag / 2);
}
function fmtDate(iso) {
  try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch { return ''; }
}
// Tiny sparkline for a KPI tile.
function sparkline(values, color) {
  const v = (values || []).filter((x) => typeof x === 'number');
  if (v.length < 2) return '';
  const w = 92, h = 28, p = 3;
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const x = (i) => p + (i / (v.length - 1)) * (w - 2 * p);
  const y = (val) => h - p - ((val - lo) / span) * (h - 2 * p);
  const pts = v.map((val, i) => `${x(i).toFixed(1)},${y(val).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="trend">
    <polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/>
    <circle cx="${x(v.length - 1).toFixed(1)}" cy="${y(v[v.length - 1]).toFixed(1)}" r="2.6" fill="${color}"/></svg>`;
}
// A delta chip comparing the latest two values. goodUp=false flips polarity (rank).
function deltaChip(arr, { unit = 'pp', goodUp = true } = {}) {
  const v = (arr || []).filter((x) => typeof x === 'number');
  if (v.length < 2) return '<span class="delta flat">● first run</span>';
  const diff = Math.round((v[v.length - 1] - v[v.length - 2]) * 10) / 10;
  if (diff === 0) return '<span class="delta flat">● no change</span>';
  const improving = goodUp ? diff > 0 : diff < 0;
  const arrow = diff > 0 ? '▲' : '▼';
  return `<span class="delta ${improving ? 'up' : 'down'}">${arrow} ${Math.abs(diff)}${unit} <span style="color:var(--ink-faint);font-weight:600">vs last</span></span>`;
}
// Multi-series line chart over time. series=[{name,color,values}], xLabels aligned.
function lineChart(series, xLabels) {
  const W = 720, H = 260, L = 40, R = 16, T = 16, B = 30;
  const n = xLabels.length;
  const allVals = series.flatMap((s) => s.values);
  const ymax = niceMax(Math.max(...allVals, 1));
  const px = (i) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const py = (v) => T + (1 - v / ymax) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * ymax));
  const grid = ticks.map((t) => `<line x1="${L}" y1="${py(t)}" x2="${W - R}" y2="${py(t)}" stroke="var(--grid)" stroke-width="1"/>
    <text x="${L - 6}" y="${py(t) + 3}" text-anchor="end" class="axis-txt">${t}%</text>`).join('');
  const xlabIdx = n <= 2 ? xLabels.map((_, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];
  const xlabs = xlabIdx.map((i) => `<text x="${px(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" class="axis-txt">${esc(xLabels[i])}</text>`).join('');
  const lines = series.map((s) => {
    const pts = s.values.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(' ');
    const last = s.values.length - 1;
    return `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/>
      <circle cx="${px(last).toFixed(1)}" cy="${py(s.values[last]).toFixed(1)}" r="3.5" fill="${s.color}" stroke="var(--surface)" stroke-width="1.5"/>
      <text x="${(px(last) - 6).toFixed(1)}" y="${(py(s.values[last]) - 8).toFixed(1)}" text-anchor="end" style="fill:${s.color};font-size:12px;font-weight:700">${s.values[last]}%</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map((s) => s.name).join(' vs '))} over time">
    ${grid}<line x1="${L}" y1="${py(0)}" x2="${W - R}" y2="${py(0)}" stroke="var(--axis)" stroke-width="1.5"/>${xlabs}${lines}</svg>`;
}
const hbar = (name, pct, max, { me = false, color = 'var(--s1)', val } = {}) =>
  `<div class="hbar ${me ? 'me' : ''}"><div class="nm" title="${esc(name)}">${esc(name)}${me ? '<span class="tag-you">YOU</span>' : ''}</div>
    <div class="track"><div class="fill" style="width:${Math.max((pct / (max || 1)) * 100, 1)}%;background:${me ? 'var(--accent)' : color}"></div></div>
    <div class="val">${val ?? pct + '%'}</div></div>`;
const legend = (items) => `<div class="legend">${items.map((i) => `<span class="key"><span class="sw ${i.line ? 'line' : ''}" style="background:${i.color}"></span>${esc(i.label)}</span>`).join('')}</div>`;


// ── Settings modal ───────────────────────────────────────────────────────────────
function openSettings() { $('#settingsModal').classList.remove('hidden'); }
function closeSettings() { $('#settingsModal').classList.add('hidden'); }

// ── AI search (Google AI Overview + ChatGPT + Gemini via DataForSEO) ─────────────
const aiState = { configured: false, config: null };

// Tiny, safe markdown → HTML (escape FIRST, then apply limited formatting).
function mdToHtml(src) {
  let s = esc(src || '');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  const lines = s.split('\n');
  let html = '', inList = false;
  for (const raw of lines) {
    const ln = raw.replace(/^\s*#{1,6}\s+(.+)$/, '<b>$1</b>');
    const m = ln.match(/^\s*(?:[-*•]|\d+\.)\s+(.+)/);
    if (m) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${m[1]}</li>`; }
    else { if (inList) { html += '</ul>'; inList = false; } if (ln.trim()) html += `<p>${ln}</p>`; }
  }
  if (inList) html += '</ul>';
  return html || '<span class="muted">No answer text.</span>';
}

const favicon = (domain) => `https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(domain || '')}`;

function brandBadge(brand) {
  if (!brand) return '<span class="bb none">Not found</span>';
  if (brand.cited) return `<span class="bb cited">★ Cited${brand.sourceRank ? ` · source #${brand.sourceRank}` : ''}</span>`;
  if (brand.mentioned) return '<span class="bb ment">✓ Mentioned</span>';
  return '<span class="bb none">Not mentioned</span>';
}

function sourceChips(sources) {
  if (!sources || !sources.length) return '<span class="muted small">No sources cited.</span>';
  return `<div class="srcchips">` + sources.slice(0, 12).map((s) => {
    const cls = s.isBrand ? 'you' : s.isCompetitor ? 'comp' : '';
    const tag = s.isBrand ? '<span class="st you">you</span>' : s.isCompetitor ? `<span class="st comp">${esc(s.competitorName || 'competitor')}</span>` : '';
    const label = s.label || s.domain || s.title || 'source';
    const sub = s.domain && s.domain !== label ? `<span class="dm2">${esc(s.domain)}</span>` : '';
    return `<a class="chip ${cls}" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title || s.label || s.domain)}">
      <span class="rk">#${s.rank}</span><img src="${favicon(s.domain)}" alt="" width="16" height="16" loading="lazy"><span class="dm">${esc(label)}</span>${sub}${tag}</a>`;
  }).join('') + `</div>`;
}

function cardShell(prompt, body, badge) {
  return `<div class="aicard"><div class="aihead"><div class="q">“${esc(prompt)}”</div><div class="bd">${badge || ''}</div></div><div class="aibody">${body}</div></div>`;
}

function aiovCard(r) {
  if (r.error) return cardShell(r.prompt, `<div class="ans no">${esc(r.error)}</div>`, '');
  if (!r.present) {
    const org = r.organic ? ` <span class="muted small">· you rank #${r.organic.position} organically</span>` : '';
    return cardShell(r.prompt, `<p class="muted">No AI Overview shown for this query.${org}</p>`, '<span class="bb none">No AI Overview</span>');
  }
  const shot = r.screenshotUrl
    ? `<div class="shot"><img src="${esc(r.screenshotUrl)}" alt="Google SERP screenshot" loading="lazy" data-shot="${esc(r.screenshotUrl)}"><span class="shotcap">Live Google SERP · click to enlarge</span></div>`
    : (aiState.config?.screenshots !== false ? `<div class="shot pending"><span class="muted small">📷 Screenshot pending — Google is still rendering this SERP.</span></div>` : '');
  const org = r.organic ? `<span class="mini-kpi">Organic #${r.organic.position}</span>` : '';
  const body = `${shot}
    <div class="aobody">${mdToHtml(r.answer)}</div>
    <div class="srcrow"><b class="small">Sources cited by the AI Overview</b>${sourceChips(r.sources)}</div>`;
  return cardShell(r.prompt, body, `${brandBadge(r.brand)} ${org}`);
}

function llmCard(r) {
  if (r.error) return cardShell(r.prompt, `<div class="ans no">${esc(r.error)}</div>`, '');
  const body = `<div class="aobody">${mdToHtml(r.answer)}</div>
    <div class="srcrow"><b class="small">Sources</b>${sourceChips(r.sources)}</div>`;
  return cardShell(r.prompt, body, brandBadge(r.brand));
}

// ── Suggestion tab — a graphical, colourful, cross-engine comparison ────────────
// Brand (you + competitor) colours for the comparison charts.
const BRAND_COLORS = ['var(--s2)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s3)'];
// Each LLM's own brand colour, for the per-engine segmentation blocks.
const ENGINE_COLOR = { chat_gpt: '#10a37f', gemini: '#1a73e8', claude: '#d97757', perplexity: '#20808d' };
// DataForSEO pricing (verified 2026-12 against dataforseo.com/pricing):
//   LLM Responses (Live) = $0.0006 base per call + the model's own token charge.
//   A cheap model adds ~$0.002/answer → ~$0.0026 all-in; premium models cost more.
// We estimate ~$0.003/call all-in and label it a rough estimate (actual shown after a run).
const EST_COST_PER_CALL = 0.003;
// Google Organic SERP (Live Advanced) = $0.002 per SERP base (deeper scans cost more).
const RANK_COST_PER_KW = 0.002;

// Heatmap cell colour: a blue scale whose intensity tracks the % (0–100).
function heatCell(v) {
  if (v == null) return { bg: 'var(--surface-3)', fg: 'var(--ink-faint)' };
  const a = 0.1 + (v / 100) * 0.82;
  return { bg: `rgba(24,99,220,${a.toFixed(3)})`, fg: v >= 52 ? '#fff' : 'var(--ink)' };
}

// A donut/pie chart as inline SVG. segs = [{label, value, color}].
function donut(segs, { size = 128, thick = 24, center = '' } = {}) {
  const vals = segs.filter((s) => s.value > 0);
  const total = vals.reduce((a, s) => a + s.value, 0);
  const r = (size - thick) / 2, cx = size / 2, cy = size / 2, C = 2 * Math.PI * r;
  let off = 0;
  const rings = total > 0 ? vals.map((s) => {
    const len = C * (s.value / total);
    const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${thick}" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(s.label)}: ${s.value}</title></circle>`;
    off += len; return el;
  }).join('') : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${thick}"/>`;
  return `<svg viewBox="0 0 ${size} ${size}" class="donut" role="img" aria-label="chart">${rings}${center ? `<text x="${cx}" y="${cy}" class="donut-c" text-anchor="middle" dominant-baseline="central">${esc(center)}</text>` : ''}</svg>`;
}
function dlegend(items) {
  return `<div class="dlegend">${items.map((i) => `<span class="dkey"><span class="sw" style="background:${i.color}"></span>${esc(i.label)}${i.value != null ? ` <b>${i.value}</b>` : ''}</span>`).join('')}</div>`;
}

// Collect the engines that actually have results on this project.
function enginesWithData() {
  return SUGGEST_SEGMENTS
    .map((seg) => ({ seg, ...SEG_META[seg], label: ENGINE_LABEL[seg], data: state.project?.[SEG_META[seg].field] }))
    .filter((e) => e.data && Array.isArray(e.data.results) && e.data.results.length);
}
const ENGINE_LABEL = { chat_gpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity' };

// Build {brands:[{name,isBrand,color}], per-engine + overall mention/citation counts}.
function buildComparison(engines) {
  const order = []; const seen = new Set();
  const youName = state.project?.brandName || 'You';
  order.push(youName); seen.add(youName.toLowerCase());
  (state.project?.competitors || []).forEach((c) => { if (c.name && !seen.has(c.name.toLowerCase())) { order.push(c.name); seen.add(c.name.toLowerCase()); } });
  for (const e of engines) for (const r of e.data.results) for (const ent of (r.entities || [])) {
    if (ent.name && !seen.has(ent.name.toLowerCase())) { order.push(ent.name); seen.add(ent.name.toLowerCase()); }
  }
  const brands = order.map((name, i) => ({ name, isBrand: name.toLowerCase() === youName.toLowerCase(), color: name.toLowerCase() === youName.toLowerCase() ? 'var(--accent)' : BRAND_COLORS[(i - 1 + BRAND_COLORS.length) % BRAND_COLORS.length] }));

  const blank = () => Object.fromEntries(brands.map((b) => [b.name, { answered: 0, mentioned: 0, cited: 0 }]));
  const perEngine = {}; const overall = blank();
  for (const e of engines) {
    const st = blank();
    for (const r of e.data.results) {
      if (r.error) continue;
      for (const b of brands) {
        const ent = (r.entities || []).find((x) => x.name === b.name);
        st[b.name].answered++; overall[b.name].answered++;
        if (ent?.mentioned) { st[b.name].mentioned++; overall[b.name].mentioned++; }
        if (ent?.cited) { st[b.name].cited++; overall[b.name].cited++; }
      }
    }
    perEngine[e.seg] = st;
  }
  const rate = (o) => (o && o.answered ? Math.round((o.mentioned / o.answered) * 100) : null);
  const crate = (o) => (o && o.answered ? Math.round((o.cited / o.answered) * 100) : null);
  return { brands, perEngine, overall, rate, crate };
}

// One per-LLM segmentation block: two pie/donut charts + stat chips.
function engineBlock(seg, brands, perEngine) {
  const label = ENGINE_LABEL[seg]; const color = ENGINE_COLOR[seg];
  const data = state.project?.[SEG_META[seg].field];
  const head = `<div class="llmhead"><span class="llmdot" style="background:${color}"></span><b>${esc(label)}</b></div>`;
  if (!data || !data.results?.length) {
    return `<div class="llmblock">${head}<div class="llm-empty muted">Not run yet.</div></div>`;
  }
  const sm = data.summary || {};
  const st = perEngine[seg] || {};
  const you = st[(brands.find((b) => b.isBrand) || {}).name] || { answered: 0, mentioned: 0, cited: 0 };
  if (!you.answered) {
    return `<div class="llmblock err">${head}<div class="llm-empty"><span class="no">⚠ No usable answers</span><div class="small" style="margin-top:4px">${esc(sm.firstError || 'engine returned an error')}</div><div class="muted small" style="margin-top:6px">Fix the model under ⚙️ Settings → “Load models my account supports”.</div></div></div>`;
  }
  const mRate = Math.round((you.mentioned / you.answered) * 100);
  const cRate = Math.round((you.cited / you.answered) * 100);
  const visSegs = [
    { label: 'Cited', value: you.cited, color: 'var(--good)' },
    { label: 'Mentioned', value: Math.max(you.mentioned - you.cited, 0), color: 'var(--s1)' },
    { label: 'Absent', value: Math.max(you.answered - you.mentioned, 0), color: 'var(--surface-3)' },
  ];
  const shareSegs = brands.map((b) => ({ label: b.name, value: (st[b.name]?.mentioned) || 0, color: b.color })).filter((s) => s.value > 0);
  const chips = `<div class="llmchips"><span class="lchip">Mention <b>${mRate}%</b></span><span class="lchip">Cited <b>${cRate}%</b></span><span class="lchip">${you.answered} ans</span>${sm.errored ? `<span class="lchip warn" title="${esc(sm.firstError || '')}">${sm.errored} err</span>` : ''}</div>`;
  return `<div class="llmblock">${head}${chips}
    <div class="donuts">
      <div class="donutbox"><div class="dt">Your visibility</div>${donut(visSegs, { center: mRate + '%' })}${dlegend(visSegs)}</div>
      <div class="donutbox"><div class="dt">Share of mentions</div>${donut(shareSegs)}${dlegend(shareSegs.length ? shareSegs : [{ label: 'none', value: 0, color: 'var(--surface-3)' }])}</div>
    </div></div>`;
}

function renderComparison() {
  const el = $('#compareOut'); if (!el) return;
  const engines = enginesWithData();
  if (!engines.length) {
    el.innerHTML = '<p class="muted">No comparison yet. Add competitors on the <b>Website</b> tab and prompts on the <b>Prompts</b> tab, then click <b>Run all 4 AI engines</b> — or load demo data from <b>⚙️ Settings</b>.</p>';
    return;
  }
  const youName = state.project?.brandName || 'You';
  const { brands, perEngine, overall, rate, crate } = buildComparison(engines);

  const ranked = [...brands].sort((a, b) => (rate(overall[b.name]) || 0) - (rate(overall[a.name]) || 0));
  const youRank = ranked.findIndex((b) => b.isBrand) + 1;
  const youO = overall[youName] || { answered: 0, mentioned: 0, cited: 0 };
  const tile = (l, v, sub) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="foot"><span class="sub">${sub || ''}</span></div></div>`;
  const kpis = `<div class="kpis">
    ${tile('Engines run', `${engines.length}/4`, engines.map((e) => e.label).join(', '))}
    ${tile('Your mention rate', (rate(youO) ?? 0) + '%', `named in ${youO.mentioned} of ${youO.answered}`)}
    ${tile('Your citation rate', (crate(youO) ?? 0) + '%', `linked in ${youO.cited} answers`)}
    ${tile('Your rank', youRank ? '#' + youRank : '—', `of ${brands.length} brands`)}
  </div>`;

  // Engine error chips (so Gemini/Claude failures are obvious and explained).
  const engErrs = engines.filter((e) => e.data.summary?.errored).map((e) => `<span class="eng off" title="${esc(e.data.summary.firstError || '')}"><span class="dot"></span>${esc(e.label)}: ${e.data.summary.errored}/${e.data.summary.prompts} errored</span>`).join('');

  // Per-LLM segmentation — pie charts for each of the four engines.
  const llm = `<div class="viz"><h3>By engine <span class="muted" style="font-weight:500">— your visibility &amp; share of mentions per LLM</span></h3>
    <p class="cap"><b>How to read:</b> left pie = your answers that <b>cite</b> you / <b>mention</b> you / leave you <b>absent</b>; right pie = how the mentions split between you and competitors on that engine.</p>
    <div class="llmgrid">${SUGGEST_SEGMENTS.map((seg) => engineBlock(seg, brands, perEngine)).join('')}</div></div>`;

  // Overall mention leaderboard — colourful bars, you highlighted.
  const lbMax = Math.max(...brands.map((b) => rate(overall[b.name]) || 0), 1);
  const lb = `<div class="viz"><h3>Who the AIs name most <span class="muted" style="font-weight:500">(all engines combined)</span></h3>
    <p class="cap"><b>How to read:</b> the share of AI answers that mention each brand. Your bar is highlighted.</p>
    <div class="hbars">${ranked.map((b) => {
      const v = rate(overall[b.name]) || 0;
      return `<div class="hbar"><div class="nm">${esc(b.name)}${b.isBrand ? ' <span class="tag-you">you</span>' : ''}</div>
        <div class="track"><div class="fill" style="width:${Math.max((v / lbMax) * 100, 2)}%;background:${b.color}"></div></div>
        <div class="val">${v}%</div></div>`;
    }).join('')}</div></div>`;

  // Heatmap: brands × engines (+ overall), coloured by mention rate.
  const cols = [...engines.map((e) => ({ key: e.seg, label: e.label })), { key: '__all', label: 'Overall' }];
  const cellVal = (brandName, colKey) => colKey === '__all' ? rate(overall[brandName]) : rate(perEngine[colKey][brandName]);
  const heat = `<div class="viz"><h3>Mention-rate heatmap <span class="muted" style="font-weight:500">— brand × engine</span></h3>
    <p class="cap"><b>How to read:</b> how often each assistant names each brand. Darker = named more often — spot which engine a competitor owns.</p>
    <div class="heatwrap"><table class="heat"><thead><tr><th>Brand</th>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${brands.map((b) => `<tr><td class="bname"><span class="dotc" style="background:${b.color}"></span>${esc(b.name)}${b.isBrand ? ' <span class="tag-you">you</span>' : ''}</td>${cols.map((c) => {
      const v = cellVal(b.name, c.key); const hc = heatCell(v);
      return `<td class="hcell" style="background:${hc.bg};color:${hc.fg}">${v == null ? '—' : v + '%'}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div></div>`;

  // Citation leaderboard — you vs competitors.
  const cMax = Math.max(...brands.map((b) => crate(overall[b.name]) || 0), 1);
  const cite = `<div class="viz"><h3>Who gets cited (linked) most</h3>
    <p class="cap"><b>How to read:</b> being <b>cited</b> (linked as a source) is stronger than being named — close this gap to win clicks, not just mentions.</p>
    <div class="hbars">${[...brands].sort((a, b) => (crate(overall[b.name]) || 0) - (crate(overall[a.name]) || 0)).map((b) => {
      const v = crate(overall[b.name]) || 0;
      return `<div class="hbar"><div class="nm">${esc(b.name)}${b.isBrand ? ' <span class="tag-you">you</span>' : ''}</div>
        <div class="track"><div class="fill" style="width:${Math.max((v / cMax) * 100, 2)}%;background:${b.color}"></div></div>
        <div class="val">${v}%</div></div>`;
    }).join('')}</div></div>`;

  el.innerHTML = kpis + (engErrs ? `<div class="engines" style="margin:10px 0 2px">${engErrs}</div>` : '') + llm + lb + heat + cite;
}

// Run all four engines one after another, re-rendering the comparison as each lands.
function trackEngineOnce(seg) {
  return new Promise((resolve) => {
    const meta = SEG_META[seg];
    const es = new EventSource(`/api/projects/${state.project.id}/ai/llm/track?platform=${encodeURIComponent(seg)}`);
    es.addEventListener('start', (ev) => { const d = JSON.parse(ev.data); $('#runAllStatus').innerHTML = `<span class="spin"></span> ${meta.label}: asking ${esc(d.model)} ${d.total} prompts…`; });
    es.addEventListener('progress', (ev) => { const d = JSON.parse(ev.data); $('#runAllStatus').innerHTML = `<span class="spin"></span> ${meta.label}: ${d.done}/${d.total} prompts…`; });
    es.addEventListener('done', (ev) => {
      const d = JSON.parse(ev.data); es.close();
      state.project[meta.field] = d.results;
      if (seg === 'gemini') renderLlm('gemini', d.results);
      if (seg === 'chat_gpt') renderLlm('chatgpt', d.results);
      renderComparison(); updateStepper();
      resolve({ ok: true });
    });
    es.addEventListener('error', (ev) => { es.close(); let m = 'request failed'; try { m = JSON.parse(ev.data).error; } catch {} resolve({ ok: false, error: m, seg }); });
  });
}

async function runAllEngines() {
  if (!aiGuard('#runAllStatus')) return;
  const btn = $('#runAllBtn'); btn.disabled = true;
  const failed = [];
  for (const seg of SUGGEST_SEGMENTS) {
    const res = await trackEngineOnce(seg);
    if (!res.ok) failed.push(`${SEG_META[seg].label} (${res.error})`);
  }
  btn.disabled = false;
  renderComparison();
  $('#runAllStatus').innerHTML = failed.length
    ? `done — but ${failed.length} engine(s) failed: <span class="no">${esc(failed.join('; '))}</span>. Check models in ⚙️ Settings.`
    : 'done — all 4 engines compared ✓';
}

function aiSummaryTiles(s, kind) {
  const tile = (l, v, sub) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="foot"><span class="sub">${sub || ''}</span></div></div>`;
  if (kind === 'overview') {
    return `<div class="kpis">
      ${tile('AI Overviews', `${s.present}/${s.prompts}`, 'prompts that triggered one')}
      ${tile('You mentioned', s.mentionRate + '%', `${s.mentioned} of ${s.present}`)}
      ${tile('You cited', s.citationRate + '%', `${s.cited} linked as a source`)}
      ${tile('Avg source rank', s.avgSourceRank ?? '—', 'when you are cited')}
    </div>`;
  }
  return `<div class="kpis">
    ${tile('Answered', `${s.answered}/${s.prompts}`, 'prompts answered')}
    ${tile('You mentioned', s.mentionRate + '%', `${s.mentioned} of ${s.answered}`)}
    ${tile('You cited', s.citationRate + '%', `${s.cited} linked as a source`)}
    ${tile('Top source', s.topDomains?.[0]?.domain || '—', s.topDomains?.[0] ? `${s.topDomains[0].count}× cited` : '')}
  </div>`;
}

function topDomainsViz(s) {
  if (!s.topDomains?.length) return '';
  const max = Math.max(...s.topDomains.map((d) => d.count), 1);
  return `<div class="viz"><h3>Most-cited sources</h3>
    <p class="cap"><b>How to read:</b> the domains these answers lean on most. Earn a mention on these and you're far likelier to be cited.</p>
    <div class="hbars">${s.topDomains.map((d) => {
      const color = d.isBrand ? 'var(--accent)' : d.isCompetitor ? 'var(--red)' : 'var(--s1)';
      const label = d.domain + (d.isBrand ? ' (you)' : d.isCompetitor ? ` (${d.competitorName || 'competitor'})` : '');
      return hbar(label, d.count, max, { color, val: d.count });
    }).join('')}</div></div>`;
}

function bindShots() {
  $$('#aiovOut img[data-shot]').forEach((img) => img.onclick = () => {
    $('#shotLightboxImg').src = img.dataset.shot;
    $('#shotLightbox').classList.remove('hidden');
  });
}

function renderAiov(results) {
  if (!results) return;
  const s = results.summary;
  $('#aiovOut').innerHTML = aiSummaryTiles(s, 'overview') + topDomainsViz(s)
    + `<p class="muted small" style="margin:10px 0 4px">Checked ${fmtDate(results.ts)} · ${esc(results.location)}${results.cost ? ` · cost $${results.cost.toFixed(4)}` : ''}</p>`
    + `<div class="aicards">${results.results.map(aiovCard).join('')}</div>`;
  bindShots();
}
function renderLlm(which, results) {
  if (!results) return;
  const out = which === 'gemini' ? '#geminiOut' : '#gptOut';
  const s = results.summary;
  $(out).innerHTML = aiSummaryTiles(s, 'llm') + topDomainsViz(s)
    + `<p class="muted small" style="margin:10px 0 4px">Checked ${fmtDate(results.ts)} · ${esc(results.model || '')}${results.cost ? ` · cost $${results.cost.toFixed(4)}` : ''}</p>`
    + `<div class="aicards">${results.results.map(llmCard).join('')}</div>`;
}

function aiGuard(statusSel) {
  if (!state.project) { $(statusSel).innerHTML = '<span class="no">Scan a website &amp; generate prompts first.</span>'; return false; }
  if (!aiState.configured) { $(statusSel).innerHTML = '<span class="no">Connect DataForSEO (⚙️ Settings).</span>'; openSettings(); return false; }
  if (!state.project.prompts?.length) { $(statusSel).innerHTML = '<span class="no">Generate prompts first (Prompts tab).</span>'; return false; }
  return true;
}

function runAiov() {
  if (!aiGuard('#aiovStatus')) return;
  $('#aiovGoBtn').disabled = true;
  const acc = [];
  const paint = () => { $('#aiovOut').innerHTML = `<div class="aicards">${acc.map(aiovCard).join('')}</div>`; bindShots(); };
  const es = new EventSource(`/api/projects/${state.project.id}/ai/overview/track`);
  es.addEventListener('start', (ev) => { const d = JSON.parse(ev.data); $('#aiovStatus').innerHTML = `<span class="spin"></span> searching Google for ${d.total} prompts (${esc(d.location)})…`; $('#aiovOut').innerHTML = ''; });
  es.addEventListener('progress', (ev) => { const d = JSON.parse(ev.data); acc.push(d.row); $('#aiovStatus').innerHTML = `<span class="spin"></span> ${d.done}/${d.total} prompts…`; paint(); });
  es.addEventListener('phase', (ev) => { const d = JSON.parse(ev.data); $('#aiovStatus').innerHTML = `<span class="spin"></span> answers ready · ${esc(d.phase)}`; });
  es.addEventListener('screenshot', (ev) => { const d = JSON.parse(ev.data); const row = acc.find((r) => r.promptId === d.promptId); if (row) { row.screenshotUrl = d.url; paint(); } });
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data); es.close(); $('#aiovGoBtn').disabled = false;
    const s = d.results.summary;
    $('#aiovStatus').textContent = `done — ${s.present}/${s.prompts} AI Overviews · you cited in ${s.cited}${d.results.cost ? ` · $${d.results.cost.toFixed(4)}` : ''}`;
    state.project.aiovResults = d.results; renderAiov(d.results); updateStepper();
  });
  es.addEventListener('error', (ev) => { es.close(); $('#aiovGoBtn').disabled = false; let m = 'AI Overview check failed'; try { m = JSON.parse(ev.data).error; } catch {} $('#aiovStatus').innerHTML = `<span class="no">${esc(m)}</span>`; });
}

function runLlm(platform) {
  const which = platform === 'gemini' ? 'gemini' : 'chatgpt';
  const btn = which === 'gemini' ? '#geminiGoBtn' : '#gptGoBtn';
  const st = which === 'gemini' ? '#geminiStatus' : '#gptStatus';
  const out = which === 'gemini' ? '#geminiOut' : '#gptOut';
  if (!aiGuard(st)) return;
  $(btn).disabled = true;
  const acc = [];
  const paint = () => { $(out).innerHTML = `<div class="aicards">${acc.map(llmCard).join('')}</div>`; };
  const es = new EventSource(`/api/projects/${state.project.id}/ai/llm/track?platform=${platform === 'gemini' ? 'gemini' : 'chat_gpt'}`);
  es.addEventListener('start', (ev) => { const d = JSON.parse(ev.data); $(st).innerHTML = `<span class="spin"></span> asking ${esc(d.model)} ${d.total} prompts…`; $(out).innerHTML = ''; });
  es.addEventListener('progress', (ev) => { const d = JSON.parse(ev.data); acc.push(d.row); $(st).innerHTML = `<span class="spin"></span> ${d.done}/${d.total} prompts…`; paint(); });
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data); es.close(); $(btn).disabled = false;
    const s = d.results.summary;
    $(st).textContent = `done — named in ${s.mentioned}/${s.answered} · cited in ${s.cited}${d.results.cost ? ` · $${d.results.cost.toFixed(4)}` : ''}`;
    if (which === 'gemini') state.project.geminiResults = d.results; else state.project.gptResults = d.results;
    renderLlm(which, d.results); updateStepper();
  });
  es.addEventListener('error', (ev) => { es.close(); $(btn).disabled = false; let m = 'request failed'; try { m = JSON.parse(ev.data).error; } catch {} $(st).innerHTML = `<span class="no">${esc(m)}</span>`; });
}

function fillAiConfig(c) {
  if (!c) return;
  const set = (id, v) => { const el = $(id); if (el != null && v != null) el.value = v; };
  set('#ai_location', c.location); set('#ai_language', c.language); set('#ai_device', c.device);
  set('#ai_gptModel', c.gptModel); set('#ai_geminiModel', c.geminiModel);
  set('#ai_claudeModel', c.claudeModel); set('#ai_perplexityModel', c.perplexityModel);
  if ($('#ai_webSearch')) $('#ai_webSearch').checked = c.webSearch !== false;
  if ($('#ai_screenshots')) $('#ai_screenshots').checked = c.screenshots !== false;
}

async function loadAi() {
  if (!state.project) return;
  try {
    const d = await api(`/api/projects/${state.project.id}/ai`);
    aiState.configured = d.configured; aiState.config = d.config;
    fillAiConfig(d.config);
    if (d.overview) renderAiov(d.overview);
    if (d.gemini) renderLlm('gemini', d.gemini);
    if (d.chatgpt) renderLlm('chatgpt', d.chatgpt);
    // Suggestion tab — the four AI-Optimization segments feed one comparison.
    state.project.gptResults = d.chatgpt || state.project.gptResults;
    state.project.geminiResults = d.gemini || state.project.geminiResults;
    state.project.claudeResults = d.claude || state.project.claudeResults;
    state.project.perplexityResults = d.perplexity || state.project.perplexityResults;
    renderComparison();
    updateStepper();
  } catch { /* non-fatal */ }
}

async function saveAiConfig() {
  if (!state.project) { $('#aiCfgStatus').innerHTML = '<span class="no">Open or scan a project first.</span>'; return; }
  const body = {
    location: $('#ai_location').value, language: $('#ai_language').value, device: $('#ai_device').value,
    gptModel: $('#ai_gptModel').value.trim(), geminiModel: $('#ai_geminiModel').value.trim(),
    claudeModel: $('#ai_claudeModel').value.trim(), perplexityModel: $('#ai_perplexityModel').value.trim(),
    webSearch: $('#ai_webSearch').checked, screenshots: $('#ai_screenshots').checked,
  };
  $('#aiCfgStatus').innerHTML = '<span class="spin"></span> saving…';
  try {
    const d = await api(`/api/projects/${state.project.id}/ai/config`, { method: 'PUT', body: JSON.stringify(body) });
    aiState.config = d.config; $('#aiCfgStatus').textContent = 'saved ✓';
  } catch (e) { $('#aiCfgStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}

// Populate the model datalists with what the account can actually use.
async function loadModels() {
  $('#modelsStatus').innerHTML = '<span class="spin"></span> asking DataForSEO…';
  try {
    const d = await api('/api/ai/models');
    if (!d.configured) { $('#modelsStatus').innerHTML = '<span class="no">Connect DataForSEO first (above).</span>'; return; }
    const map = { chat_gpt: 'dl_gpt', gemini: 'dl_gemini', claude: 'dl_claude', perplexity: 'dl_perplexity' };
    let total = 0;
    for (const [plat, dlId] of Object.entries(map)) {
      const list = d.models[plat] || [];
      total += list.length;
      const dl = $('#' + dlId);
      if (dl) dl.innerHTML = list.map((m) => `<option value="${esc(m)}">`).join('');
    }
    const empties = Object.entries(d.models).filter(([, v]) => !v.length).map(([k]) => ENGINE_LABEL[k]);
    $('#modelsStatus').innerHTML = total
      ? `✓ loaded — click a field to pick.${empties.length ? ` <span class="no">No models for: ${esc(empties.join(', '))} (your DataForSEO plan may not include them).</span>` : ''}`
      : '<span class="no">No models returned — your DataForSEO plan may not include AI Optimization.</span>';
  } catch (e) { $('#modelsStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}

// ── One combined PDF report (print-to-PDF, all tabs in one document) ──────────────
function downloadReport() {
  const p = state.project;
  if (!p) { alert('Open or scan a project first, then download its report.'); return; }
  const html = buildReportHtml(p);
  const win = window.open('', '_blank');
  if (!win) { alert('Please allow pop-ups for this site to download the PDF report.'); return; }
  win.document.open();
  win.document.write(html);
  win.document.close();
}

function fmtFull(iso) { try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } }

function rptBadge(brand) {
  if (!brand) return '<span class="rbb none">Not found</span>';
  if (brand.cited) return `<span class="rbb cited">Cited${brand.sourceRank ? ` · source #${brand.sourceRank}` : ''}</span>`;
  if (brand.mentioned) return '<span class="rbb ment">Mentioned</span>';
  return '<span class="rbb none">Not mentioned</span>';
}
function rptSources(sources) {
  if (!sources || !sources.length) return '<div class="rmuted">No sources cited.</div>';
  return '<ol class="rsrc">' + sources.slice(0, 15).map((s) => {
    const tag = s.isBrand ? ' <b class="ryou">[you]</b>' : s.isCompetitor ? ` <b class="rcomp">[${esc(s.competitorName || 'competitor')}]</b>` : '';
    const label = esc(s.label || s.domain || 'source');
    return `<li><a href="${esc(s.url)}">${label}</a> <span class="rmuted">${esc(s.domain || '')}</span>${tag}</li>`;
  }).join('') + '</ol>';
}
function rptAnswerCard(r, kind) {
  if (r.error) return `<div class="rcard"><div class="rq">“${esc(r.prompt)}”</div><div class="rerr">${esc(r.error)}</div></div>`;
  if (kind === 'overview' && !r.present) {
    const org = r.organic ? ` You rank #${r.organic.position} organically.` : '';
    return `<div class="rcard"><div class="rq">“${esc(r.prompt)}”</div><div class="rmuted">No AI Overview shown for this query.${org}</div></div>`;
  }
  const org = (kind === 'overview' && r.organic) ? `<span class="rmini">Organic #${r.organic.position}</span>` : '';
  const shot = (kind === 'overview' && r.screenshotUrl) ? `<img class="rshot" src="${esc(r.screenshotUrl)}" alt="SERP screenshot">` : '';
  return `<div class="rcard">
    <div class="rq">“${esc(r.prompt)}” <span class="rbd">${rptBadge(r.brand)} ${org}</span></div>
    ${shot}
    <div class="rans">${mdToHtml(r.answer)}</div>
    <div class="rsrch">Sources</div>${rptSources(r.sources)}
  </div>`;
}

function buildReportHtml(p) {
  const brand = esc(p.brandName || p.name || 'Your brand');
  const sections = [];

  // 1. Suggestion / overview dashboard
  const sum = p.lastSummary;
  if (sum) {
    const b = sum.brand;
    const kpis = [
      ['Share of voice', (b.shareOfVoice ?? '—') + '%'], ['Mention rate', (b.mentionRate ?? '—') + '%'],
      ['Citation rate', (b.citationRate ?? '—') + '%'], ['Avg position', b.avgRank ?? '—'],
      ['Overall rank', b.rankOverall ? '#' + b.rankOverall : '—'],
    ];
    const lb = (sum.leaderboard || []).slice(0, 10).map((l, i) => `<tr${l.isBrand ? ' class="rhi"' : ''}><td>${i + 1}</td><td>${esc(l.name)}${l.isBrand ? ' (you)' : ''}</td><td>${l.shareOfVoice}%</td></tr>`).join('');
    const recs = (p.recommendations?.items || []).map((r) => `<li><b>${esc(r.action)}</b> — <span class="rmuted">${esc(r.why)}</span></li>`).join('');
    sections.push(`<section><h2>AI answer visibility — summary</h2>
      <div class="rkpis">${kpis.map(([l, v]) => `<div class="rkpi"><div class="rl">${l}</div><div class="rv">${v}</div></div>`).join('')}</div>
      ${lb ? `<h3>Who AI recommends</h3><table class="rtbl"><tr><th>#</th><th>Brand</th><th>Share of voice</th></tr>${lb}</table>` : ''}
      ${recs ? `<h3>How to rank higher</h3><ul class="rlist">${recs}</ul>` : ''}</section>`);
  }

  // 2. Google AI Overview
  if (p.aiovResults?.results?.length) {
    const r = p.aiovResults, s = r.summary;
    sections.push(`<section class="rbreak"><h2>Google — AI Overview</h2>
      <div class="rmeta">${esc(r.location || '')} · checked ${fmtFull(r.ts)}${r.cost ? ` · cost $${r.cost.toFixed(4)}` : ''}</div>
      <div class="rkpis">
        <div class="rkpi"><div class="rl">AI Overviews</div><div class="rv">${s.present}/${s.prompts}</div></div>
        <div class="rkpi"><div class="rl">You mentioned</div><div class="rv">${s.mentionRate}%</div></div>
        <div class="rkpi"><div class="rl">You cited</div><div class="rv">${s.citationRate}%</div></div>
        <div class="rkpi"><div class="rl">Avg source rank</div><div class="rv">${s.avgSourceRank ?? '—'}</div></div>
      </div>
      ${r.results.map((x) => rptAnswerCard(x, 'overview')).join('')}</section>`);
  }

  // 3. Gemini  4. ChatGPT
  for (const [key, title] of [['gptResults', 'ChatGPT'], ['geminiResults', 'Gemini'], ['claudeResults', 'Claude'], ['perplexityResults', 'Perplexity']]) {
    const r = p[key];
    if (!r?.results?.length) continue;
    const s = r.summary;
    sections.push(`<section class="rbreak"><h2>${title}</h2>
      <div class="rmeta">${esc(r.model || '')} · checked ${fmtFull(r.ts)}${r.cost ? ` · cost $${r.cost.toFixed(4)}` : ''}</div>
      <div class="rkpis">
        <div class="rkpi"><div class="rl">Answered</div><div class="rv">${s.answered}/${s.prompts}</div></div>
        <div class="rkpi"><div class="rl">You mentioned</div><div class="rv">${s.mentionRate}%</div></div>
        <div class="rkpi"><div class="rl">You cited</div><div class="rv">${s.citationRate}%</div></div>
      </div>
      ${r.results.map((x) => rptAnswerCard(x, 'llm')).join('')}</section>`);
  }

  // 5. Google rank tracking
  if (p.rankResults?.keywords?.length) {
    const r = p.rankResults, s = r.summary;
    const rows = [...r.keywords].sort((a, c) => (a.position ?? 999) - (c.position ?? 999)).map((k) => {
      const pos = k.position == null ? 'not in top 100' : '#' + k.position;
      const url = k.url && !/google\.com\/goto/.test(k.url) ? esc(k.url) : esc(k.displayUrl || '—');
      const comp = k.topCompetitor ? `${esc(k.topCompetitor.name)} #${k.topCompetitor.position}` : '—';
      return `<tr><td>${esc(k.keyword)}</td><td>${pos}</td><td class="rurl">${url}</td><td>${comp}</td></tr>`;
    }).join('');
    sections.push(`<section class="rbreak"><h2>Google keyword rankings</h2>
      <div class="rmeta">${esc(r.location || '')}, ${esc(r.language || '')} · checked ${fmtFull(r.ts)}${r.cost ? ` · cost $${r.cost.toFixed(2)}` : ''}</div>
      <div class="rkpis">
        <div class="rkpi"><div class="rl">Avg position</div><div class="rv">${s.avgPosition ?? '—'}</div></div>
        <div class="rkpi"><div class="rl">Top 3</div><div class="rv">${s.top3}</div></div>
        <div class="rkpi"><div class="rl">Top 10</div><div class="rv">${s.top10}</div></div>
        <div class="rkpi"><div class="rl">Ranking</div><div class="rv">${s.found}/${s.tracked}</div></div>
      </div>
      <table class="rtbl"><tr><th>Keyword</th><th>Position</th><th>Ranking URL</th><th>Top competitor</th></tr>${rows}</table></section>`);
  }

  // 6. Prompts
  if (p.prompts?.length) {
    sections.push(`<section class="rbreak"><h2>Prompts tested <span class="rmuted">(${p.prompts.length})</span></h2>
      <ol class="rlist">${p.prompts.map((pr) => `<li>${esc(pr.text)} <span class="rmuted">${esc(pr.intent || '')}</span></li>`).join('')}</ol></section>`);
  }

  if (!sections.length) sections.push('<section><p class="rmuted">This project has no results yet. Run a check from any tab, then download the report.</p></section>');

  const css = `
    *{box-sizing:border-box} body{font-family:Inter,-apple-system,Segoe UI,Roboto,sans-serif;color:#16140c;margin:0;padding:32px 36px;font-size:13px;line-height:1.5}
    .rhead{border-bottom:3px solid #1863dc;padding-bottom:14px;margin-bottom:20px}
    .rhead h1{margin:0 0 4px;font-size:24px} .rhead .rsub{color:#54503f;font-size:13px}
    .rlogo{display:inline-block;width:26px;height:26px;background:#1863dc;color:#fff;font-weight:800;text-align:center;line-height:26px;border-radius:7px;margin-right:8px}
    section{margin:22px 0} h2{font-size:17px;border-bottom:1px solid #e6e1d0;padding-bottom:6px;margin:0 0 10px}
    h3{font-size:13.5px;margin:16px 0 6px} .rmeta{color:#8a846d;font-size:11.5px;margin:-4px 0 12px}
    .rkpis{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0 14px}
    .rkpi{border:1px solid #e6e1d0;border-radius:10px;padding:9px 14px;min-width:110px}
    .rkpi .rl{font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:#8a846d;font-weight:700}
    .rkpi .rv{font-size:20px;font-weight:800}
    .rtbl{width:100%;border-collapse:collapse;font-size:12px;margin:6px 0 10px}
    .rtbl th,.rtbl td{text-align:left;padding:5px 8px;border-bottom:1px solid #eee7d6;vertical-align:top}
    .rtbl th{color:#54503f;font-size:10.5px;text-transform:uppercase;letter-spacing:.03em}
    .rtbl tr.rhi{background:#e7effc;font-weight:600} .rurl{color:#1863dc;word-break:break-all;max-width:240px}
    .rlist{margin:4px 0 0;padding-left:20px} .rlist li{margin:3px 0}
    .rcard{border:1px solid #e6e1d0;border-radius:10px;padding:12px 14px;margin:10px 0;page-break-inside:avoid}
    .rq{font-weight:700;margin-bottom:8px} .rbd{font-weight:400;white-space:nowrap}
    .rans{font-size:12px;line-height:1.55} .rans p{margin:0 0 6px} .rans ul{margin:4px 0 8px;padding-left:18px} .rans a{color:#1863dc;text-decoration:none}
    .rerr{color:#c23526;background:#fbeceb;padding:8px 10px;border-radius:8px}
    .rsrch{font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:#8a846d;font-weight:700;margin:10px 0 2px;border-top:1px dashed #e6e1d0;padding-top:8px}
    .rsrc{margin:2px 0;padding-left:20px;font-size:11.5px} .rsrc li{margin:2px 0} .rsrc a{color:#1863dc;text-decoration:none}
    .rmuted{color:#8a846d} .ryou{color:#1863dc} .rcomp{color:#c23526}
    .rbb,.rmini{display:inline-block;font-size:10px;font-weight:800;padding:2px 8px;border-radius:999px}
    .rbb.cited{background:#e2f1e1;color:#2f7a2b} .rbb.ment{background:#dcebfb;color:#1863dc} .rbb.none{background:#eef1f6;color:#8a94a4}
    .rmini{background:#e7effc;color:#1251b8;margin-left:4px}
    .rshot{display:block;width:100%;max-width:560px;border:1px solid #e6e1d0;border-radius:8px;margin:4px 0 10px}
    .rbreak{page-break-before:always}
    @media print{body{padding:0}@page{margin:16mm 14mm}}
  `;

  return `<!doctype html><html><head><meta charset="utf-8">
    <title>JustPrompt report — ${brand}</title>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap">
    <style>${css}</style></head><body>
    <div class="rhead"><h1><span class="rlogo">J</span>${brand} — AI visibility report</h1>
      <div class="rsub">JustPrompt · GEO / AEO · generated ${fmtFull(new Date().toISOString())}${p.brandDomain ? ' · ' + esc(p.brandDomain) : ''}</div></div>
    ${sections.join('\n')}
    <script>window.onload=function(){setTimeout(function(){window.focus();window.print();},400);};<\/script>
  </body></html>`;
}

// ── Wiring ──────────────────────────────────────────────────────────────────────
$$('#tabs .tab').forEach((t) => t.onclick = () => showTab(t.dataset.tab));
$('#preferFree').onchange = loadHealth;
$('#ghostToggle').onchange = onGhostToggle;
$('#demoBtn').onclick = loadDemo;
$('#saveKeysBtn').onclick = saveKeys;
$('#clearKeysBtn').onclick = clearKeys;
$('#addCompBtn').onclick = () => $('#competitors').appendChild(compRow());
$('#scanBtn').onclick = scan;
$('#siteUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') scan(); });
$('#suggestBtn').onclick = genPrompts;
$('#genPromptsBtn').onclick = genPrompts;
$('#refineBtn').onclick = refineKeywords;
$('#copyKwBtn').onclick = copyKeywords;
$('#addPromptBtn').onclick = addPrompt;
$('#savePromptsBtn').onclick = () => savePrompts().catch((e) => alert(e.message));
$('#rankGoBtn').onclick = checkGoogleRanks;
$('#saveDfsBtn').onclick = saveDfs;
$('#saveRankCfgBtn').onclick = () => saveRankConfig();
$('#rankKeywords').addEventListener('input', updateRankKwCount);
$('#saveSemBtn').onclick = saveSemrush;
$('#semKwBtn').onclick = semEnrich;
$('#semRankBtn').onclick = semRanks;
$('#semCompBtn').onclick = semCompare;

// PDF report (one combined document for the whole project)
$('#pdfBtn').onclick = downloadReport;

// Settings modal
$('#settingsBtn').onclick = openSettings;
$('#settingsClose').onclick = closeSettings;
$('#settingsBackdrop').onclick = closeSettings;
$('#saveAiCfgBtn').onclick = saveAiConfig;
$('#loadModelsBtn').onclick = loadModels;
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  $('#settingsModal').classList.add('hidden');
  $('#shotLightbox').classList.add('hidden');
});

// Suggestion tab — engine sub-tabs + per-engine run buttons
$('#runAllBtn').onclick = runAllEngines;

// Google sub-tabs + AI run buttons
$$('#googleSubtabs .subtab').forEach((t) => t.onclick = () => showSubtab(t.dataset.subtab));
$('#aiovGoBtn').onclick = runAiov;
$('#geminiGoBtn').onclick = () => runLlm('gemini');
$('#gptGoBtn').onclick = () => runLlm('chat_gpt');

// Screenshot lightbox
$('#shotLightbox').onclick = () => $('#shotLightbox').classList.add('hidden');

(async function init() {
  fillKeyInputs();
  const ghostOn = ghostStored();
  $('#ghostToggle').checked = ghostOn;
  $('#ghostHint').classList.toggle('hidden', !ghostOn);
  await pushStoredKeys(); // re-apply browser-saved keys to the server (survives restarts)
  if (ghostOn) await pushGhost(true); // re-apply ghost toggle (server holds it in memory)
  try { await loadHealth(); } catch (e) { $('#keyHint').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  loadDfsStatus();
  loadSemStatus();
  updateStepper();
  await loadRecent();
})();
