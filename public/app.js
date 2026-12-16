// JustPrompt — chat-first front-end.
// A single chat understands what you type (website / competitors / keywords),
// then walks you through clusters → prompts → a comprehensive AI-visibility report.
// All the data/visualisation logic is shared with the sidebar section views.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n0 = (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString());
const money = (v) => (v == null ? '—' : '$' + Number(v).toFixed(2));
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const domOf = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return String(u || '').replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].toLowerCase(); } };

const state = {
  projects: [], project: null, health: null,
  view: 'chat', sidebarCollapsed: false,
  flow: null, pick: null, extraClusters: [],
  reportCardEl: null, detailUI: { engine: 'all', q: '', sort: 'relevance' },
};

const aiState = { configured: false, config: null };
const rankState = { configured: false };
const semState = { configured: false };

const SUGGEST_SEGMENTS = ['chat_gpt', 'gemini', 'claude', 'perplexity'];
const SEG_META = {
  chat_gpt: { label: 'ChatGPT', field: 'gptResults', btn: 'Ask ChatGPT' },
  gemini: { label: 'Gemini', field: 'geminiResults', btn: 'Ask Gemini' },
  claude: { label: 'Claude', field: 'claudeResults', btn: 'Ask Claude' },
  perplexity: { label: 'Perplexity', field: 'perplexityResults', btn: 'Ask Perplexity' },
};
const ENGINE_LABEL = { chat_gpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity' };
const ENGINE_COLOR = { chat_gpt: '#10a37f', gemini: '#1a73e8', claude: '#d97757', perplexity: '#20808d' };
const TREND_COLOR = { ...ENGINE_COLOR, ai_overview: '#ea4335' };
const TREND_LABEL = { ...ENGINE_LABEL, ai_overview: 'AI Overview' };
const BRAND_COLORS = ['var(--s2)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s3)'];
const EST_COST_PER_CALL = 0.003;
const RANK_COST_PER_KW = 0.002;
// Report engines (Google AI Overview + the four assistants) and their project fields.
const REPORT_ENGINES = ['ai_overview', 'chat_gpt', 'gemini', 'claude', 'perplexity'];
const ENGINE_FIELD = { ai_overview: 'aiovResults', chat_gpt: 'gptResults', gemini: 'geminiResults', claude: 'claudeResults', perplexity: 'perplexityResults' };

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'request failed');
  return data;
}

/* ── API keys / demo / ghost / engines ──────────────────────────────────────── */
const KEY_FIELDS = ['groq', 'gemini', 'openrouter', 'openai', 'anthropic', 'perplexity'];
const readStoredKeys = () => { try { return JSON.parse(localStorage.getItem('jp_keys') || '{}'); } catch { return {}; } };
function fillKeyInputs() { const s = readStoredKeys(); for (const f of KEY_FIELDS) { const el = $('#key_' + f); if (el) el.value = s[f] || ''; } }
async function pushStoredKeys() { const s = readStoredKeys(); if (Object.values(s).some(Boolean)) { try { await api('/api/keys', { method: 'POST', body: JSON.stringify(s) }); } catch {} } }
async function saveKeys() {
  const keys = {}; for (const f of KEY_FIELDS) { const v = ($('#key_' + f)?.value || '').trim(); if (v) keys[f] = v; }
  try { localStorage.setItem('jp_keys', JSON.stringify(keys)); } catch {}
  $('#keysStatus').innerHTML = '<span class="spin"></span> saving…';
  try { await api('/api/keys', { method: 'POST', body: JSON.stringify(keys) }); await loadHealth(); $('#keysStatus').textContent = 'saved ✓'; }
  catch (e) { $('#keysStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}
async function clearKeys() {
  try { localStorage.removeItem('jp_keys'); } catch {}
  for (const f of KEY_FIELDS) { const el = $('#key_' + f); if (el) el.value = ''; }
  try { await api('/api/keys', { method: 'POST', body: JSON.stringify(Object.fromEntries(KEY_FIELDS.map((f) => [f, '']))) }); } catch {}
  await loadHealth(); $('#keysStatus').textContent = 'cleared';
}
async function loadDemo() {
  $('#demoBtn').disabled = true; $('#demoStatus').innerHTML = '<span class="spin"></span> building demo data…';
  try {
    const { project } = await api('/api/demo', { method: 'POST', body: '{}' });
    $('#demoStatus').textContent = 'loaded ✓'; await loadRecent(); await openProject(project.id, { silent: true });
    closeSettings(); navTo('dashboard');
    botSay(`Loaded a fully-populated demo project for <b>${esc(state.project?.brandName || 'a sample brand')}</b>. Explore the sidebar — Keyword ranking, Prompt tracking, Competitor analysis and Dashboard are all live.`);
  } catch (e) { $('#demoStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
  $('#demoBtn').disabled = false;
}
const ghostStored = () => { try { return localStorage.getItem('jp_ghost') === '1'; } catch { return false; } };
async function pushGhost(on) { try { await api('/api/ghost', { method: 'POST', body: JSON.stringify({ enabled: !!on }) }); } catch {} }
async function onGhostToggle() {
  const on = $('#ghostToggle').checked; try { localStorage.setItem('jp_ghost', on ? '1' : '0'); } catch {}
  $('#ghostHint').classList.toggle('hidden', !on); await pushGhost(on); await loadHealth();
}
async function loadHealth() {
  state.health = await api(`/api/health?preferFree=${$('#preferFree').checked}`);
  const h = state.health;
  const enabled = h.engines.filter((e) => e.enabled).length;
  const live = h.engines.filter((e) => e.enabled && e.binding?.live).length;
  const tip = h.engines.map((e) => { const b = e.binding; return `${e.label}: ${b ? `${b.free ? 'free' : 'paid'}${b.live ? ' · live' : ''}` : 'no key'}`; }).join('\n');
  $('#engineStatus').innerHTML = `<span class="eng ${enabled ? 'on' : 'off'}" title="${esc(tip)}"><span class="dot"></span>${enabled}/${h.engines.length} engines${live ? ` · ${live} live` : ''}</span>`;
  if (!h.anyKey) $('#keyHint').innerHTML = `<div class="hint"><b>Ranking needs one API key.</b> Scanning + keywords work without one. <a href="https://console.groq.com/keys" target="_blank">Groq</a> is the quickest free key.</div>`;
  else {
    const liveL = h.engines.filter((e) => e.enabled && e.binding?.live).map((e) => e.label);
    $('#keyHint').innerHTML = `<p class="muted small" style="margin-top:6px">Analysis: <b>${h.analysis ? esc(h.analysis.provider + '/' + h.analysis.model) : 'heuristics'}</b>${liveL.length ? ` · live-web: <b>${liveL.map(esc).join(', ')}</b>` : ''}</p>`;
  }
}

/* ── Chart helpers (inline SVG, theme-aware) ─────────────────────────────────── */
function niceMax(v) { const m = Math.max(v, 1), mag = Math.pow(10, Math.floor(Math.log10(m))); return Math.max(Math.ceil(m / (mag / 2)) * (mag / 2), mag / 2); }
function fmtDate(iso) { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch { return ''; } }
function fmtFull(iso) { try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } }
function sparkline(values, color) {
  const v = (values || []).filter((x) => typeof x === 'number'); if (v.length < 2) return '';
  const w = 92, h = 28, p = 3, lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const x = (i) => p + (i / (v.length - 1)) * (w - 2 * p), y = (val) => h - p - ((val - lo) / span) * (h - 2 * p);
  const pts = v.map((val, i) => `${x(i).toFixed(1)},${y(val).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="trend"><polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/><circle cx="${x(v.length - 1).toFixed(1)}" cy="${y(v[v.length - 1]).toFixed(1)}" r="2.6" fill="${color}"/></svg>`;
}
function lineChart(series, xLabels, { unit = '%' } = {}) {
  const W = 720, H = 260, L = 40, R = 16, T = 16, B = 30, n = xLabels.length;
  const ymax = niceMax(Math.max(...series.flatMap((s) => s.values), 1));
  const px = (i) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R)), py = (v) => T + (1 - v / ymax) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * ymax));
  const grid = ticks.map((t) => `<line x1="${L}" y1="${py(t)}" x2="${W - R}" y2="${py(t)}" stroke="var(--grid)" stroke-width="1"/><text x="${L - 6}" y="${py(t) + 3}" text-anchor="end" class="axis-txt">${t}${unit}</text>`).join('');
  const xi = n <= 2 ? xLabels.map((_, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];
  const xl = xi.map((i) => `<text x="${px(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" class="axis-txt">${esc(xLabels[i])}</text>`).join('');
  const lines = series.map((s) => {
    const pts = s.values.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(' '), last = s.values.length - 1;
    return `<polyline fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/><circle cx="${px(last).toFixed(1)}" cy="${py(s.values[last]).toFixed(1)}" r="3.5" fill="${s.color}" stroke="var(--surface)" stroke-width="1.5"/><text x="${(px(last) - 6).toFixed(1)}" y="${(py(s.values[last]) - 8).toFixed(1)}" text-anchor="end" style="fill:${s.color};font-size:12px;font-weight:700">${s.values[last]}${unit}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="trend"><g>${grid}</g><line x1="${L}" y1="${py(0)}" x2="${W - R}" y2="${py(0)}" stroke="var(--axis)" stroke-width="1.5"/>${xl}${lines}</svg>`;
}
const lineChartCount = (series, xLabels) => lineChart(series, xLabels, { unit: '' });
const hbar = (name, pct, max, { me = false, color = 'var(--s1)', val } = {}) =>
  `<div class="hbar ${me ? 'me' : ''}"><div class="nm" title="${esc(name)}">${esc(name)}${me ? '<span class="tag-you">YOU</span>' : ''}</div><div class="track"><div class="fill" style="width:${Math.max((pct / (max || 1)) * 100, 1)}%;background:${me ? 'var(--accent)' : color}"></div></div><div class="val">${val ?? pct + '%'}</div></div>`;
const legend = (items) => `<div class="legend">${items.map((i) => `<span class="key"><span class="sw ${i.line ? 'line' : ''}" style="background:${i.color}"></span>${esc(i.label)}</span>`).join('')}</div>`;
function donut(segs, { size = 128, thick = 24, center = '' } = {}) {
  const vals = segs.filter((s) => s.value > 0), total = vals.reduce((a, s) => a + s.value, 0);
  const r = (size - thick) / 2, cx = size / 2, cy = size / 2, C = 2 * Math.PI * r; let off = 0;
  const rings = total > 0 ? vals.map((s) => { const len = C * (s.value / total); const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${thick}" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(s.label)}: ${s.value}</title></circle>`; off += len; return el; }).join('') : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${thick}"/>`;
  return `<svg viewBox="0 0 ${size} ${size}" class="donut" role="img" aria-label="chart">${rings}${center ? `<text x="${cx}" y="${cy}" class="donut-c" text-anchor="middle" dominant-baseline="central">${esc(center)}</text>` : ''}</svg>`;
}
const dlegend = (items) => `<div class="dlegend">${items.map((i) => `<span class="dkey"><span class="sw" style="background:${i.color}"></span>${esc(i.label)}${i.value != null ? ` <b>${i.value}</b>` : ''}</span>`).join('')}</div>`;
function vGroupedBars(categories, series, { ymax = 100, unit = '%' } = {}) {
  const W = 720, H = 240, L = 38, R = 12, T = 16, B = 40, n = categories.length || 1, plotW = W - L - R, plotH = H - T - B;
  const band = plotW / n, groupW = band * 0.62, barW = groupW / (series.length || 1);
  const x0 = (i) => L + band * i + (band - groupW) / 2, py = (v) => T + (1 - Math.min(v, ymax) / ymax) * plotH;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * ymax)).map((t) => `<line x1="${L}" y1="${py(t)}" x2="${W - R}" y2="${py(t)}" stroke="var(--grid)" stroke-width="1"/><text x="${L - 6}" y="${py(t) + 3}" text-anchor="end" class="axis-txt">${t}${unit}</text>`).join('');
  const bars = categories.map((c, i) => series.map((s, j) => { const v = s.values[i] || 0, x = x0(i) + barW * j, y = py(v), h = Math.max(py(0) - y, 0); return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(barW - 3, 1).toFixed(1)}" height="${h.toFixed(1)}" rx="2.5" fill="${s.color}"><title>${esc(c)} · ${esc(s.name)}: ${v}${unit}</title></rect>${v > 0 ? `<text x="${(x + (barW - 3) / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" style="fill:var(--ink-soft);font-size:10px;font-weight:700">${v}</text>` : ''}`; }).join('')).join('');
  const xl = categories.map((c, i) => `<text x="${(L + band * i + band / 2).toFixed(1)}" y="${H - 20}" text-anchor="middle" class="axis-txt" style="font-weight:600">${esc(c)}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="grouped bars">${grid}<line x1="${L}" y1="${py(0)}" x2="${W - R}" y2="${py(0)}" stroke="var(--axis)" stroke-width="1.5"/>${bars}${xl}</svg>`;
}
function stacked100(label, segs) {
  const total = segs.reduce((a, s) => a + (s.value || 0), 0) || 1;
  const parts = segs.map((s) => (s.value > 0 ? `<span class="seg" style="width:${(s.value / total * 100).toFixed(1)}%;background:${s.color}" title="${esc(s.label)}: ${s.value} (${Math.round(s.value / total * 100)}%)"></span>` : '')).join('');
  return `<div class="stkrow"><div class="nm" title="${esc(label)}">${esc(label)}</div><div class="stktrack">${parts}</div></div>`;
}
function heatCell(v) { if (v == null) return { bg: 'var(--surface-3)', fg: 'var(--ink-faint)' }; const a = 0.1 + (v / 100) * 0.82; return { bg: `rgba(24,99,220,${a.toFixed(3)})`, fg: v >= 52 ? '#fff' : 'var(--ink)' }; }

/* ── Answer rendering (markdown, source chips, cards) ────────────────────────── */
function mdToHtml(src) {
  let s = esc(src || '');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  const lines = s.split('\n'); let html = '', inList = false;
  for (const raw of lines) {
    const ln = raw.replace(/^\s*#{1,6}\s+(.+)$/, '<b>$1</b>'); const m = ln.match(/^\s*(?:[-*•]|\d+\.)\s+(.+)/);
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
  return '<div class="srcchips">' + sources.slice(0, 12).map((s) => {
    const cls = s.isBrand ? 'you' : s.isCompetitor ? 'comp' : '';
    const tag = s.isBrand ? '<span class="st you">you</span>' : s.isCompetitor ? `<span class="st comp">${esc(s.competitorName || 'competitor')}</span>` : '';
    const label = s.label || s.domain || s.title || 'source';
    const sub = s.domain && s.domain !== label ? `<span class="dm2">${esc(s.domain)}</span>` : '';
    return `<a class="chip ${cls}" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title || s.label || s.domain)}"><span class="rk">#${s.rank}</span><img src="${favicon(s.domain)}" alt="" width="16" height="16" loading="lazy"><span class="dm">${esc(label)}</span>${sub}${tag}</a>`;
  }).join('') + '</div>';
}
const cardShell = (prompt, body, badge) => `<div class="aicard"><div class="aihead"><div class="q">“${esc(prompt)}”</div><div class="bd">${badge || ''}</div></div><div class="aibody">${body}</div></div>`;
function aiovCard(r) {
  if (r.error) return cardShell(r.prompt, `<div class="ans no">${esc(r.error)}</div>`, '');
  if (!r.present) { const org = r.organic ? ` <span class="muted small">· you rank #${r.organic.position} organically</span>` : ''; return cardShell(r.prompt, `<p class="muted">No AI Overview shown for this query.${org}</p>`, '<span class="bb none">No AI Overview</span>'); }
  const shot = r.screenshotUrl ? `<div class="shot"><img src="${esc(r.screenshotUrl)}" alt="Google SERP screenshot" loading="lazy" data-shot="${esc(r.screenshotUrl)}"><span class="shotcap">Live Google SERP · click to enlarge</span></div>` : '';
  const org = r.organic ? `<span class="mini-kpi">Organic #${r.organic.position}</span>` : '';
  return cardShell(r.prompt, `${shot}<div class="aobody">${mdToHtml(r.answer)}</div><div class="srcrow"><b class="small">Sources cited by the AI Overview</b>${sourceChips(r.sources)}</div>`, `${brandBadge(r.brand)} ${org}`);
}
function llmCard(r) {
  if (r.error) return cardShell(r.prompt, `<div class="ans no">${esc(r.error)}</div>`, '');
  return cardShell(r.prompt, `<div class="aobody">${mdToHtml(r.answer)}</div><div class="srcrow"><b class="small">Sources</b>${sourceChips(r.sources)}</div>`, brandBadge(r.brand));
}
function bindShots(root = document) {
  $$('img[data-shot]', root).forEach((img) => img.onclick = () => { $('#shotLightboxImg').src = img.dataset.shot; $('#shotLightbox').classList.remove('hidden'); });
}

/* ── Comparison + overview (shared by chat report, Competitor & Dashboard) ───── */
function enginesWithData() {
  return SUGGEST_SEGMENTS.map((seg) => ({ seg, ...SEG_META[seg], label: ENGINE_LABEL[seg], data: state.project?.[SEG_META[seg].field] })).filter((e) => e.data && Array.isArray(e.data.results) && e.data.results.length);
}
function buildComparison(engines) {
  const order = [], seen = new Set(), youName = state.project?.brandName || 'You';
  order.push(youName); seen.add(youName.toLowerCase());
  (state.project?.competitors || []).forEach((c) => { if (c.name && !seen.has(c.name.toLowerCase())) { order.push(c.name); seen.add(c.name.toLowerCase()); } });
  for (const e of engines) for (const r of e.data.results) for (const ent of (r.entities || [])) if (ent.name && !seen.has(ent.name.toLowerCase())) { order.push(ent.name); seen.add(ent.name.toLowerCase()); }
  const brands = order.map((name, i) => ({ name, isBrand: name.toLowerCase() === youName.toLowerCase(), color: name.toLowerCase() === youName.toLowerCase() ? 'var(--accent)' : BRAND_COLORS[(i - 1 + BRAND_COLORS.length) % BRAND_COLORS.length] }));
  const blank = () => Object.fromEntries(brands.map((b) => [b.name, { answered: 0, mentioned: 0, cited: 0 }]));
  const perEngine = {}, overall = blank();
  for (const e of engines) {
    const st = blank();
    for (const r of e.data.results) { if (r.error) continue; for (const b of brands) { const ent = (r.entities || []).find((x) => x.name === b.name); st[b.name].answered++; overall[b.name].answered++; if (ent?.mentioned) { st[b.name].mentioned++; overall[b.name].mentioned++; } if (ent?.cited) { st[b.name].cited++; overall[b.name].cited++; } } }
    perEngine[e.seg] = st;
  }
  const rate = (o) => (o && o.answered ? Math.round((o.mentioned / o.answered) * 100) : null);
  const crate = (o) => (o && o.answered ? Math.round((o.cited / o.answered) * 100) : null);
  return { brands, perEngine, overall, rate, crate };
}
function engineBlock(seg, brands, perEngine) {
  const label = ENGINE_LABEL[seg], color = ENGINE_COLOR[seg], data = state.project?.[SEG_META[seg].field];
  const head = `<div class="llmhead"><span class="llmdot" style="background:${color}"></span><b>${esc(label)}</b></div>`;
  if (!data || !data.results?.length) return `<div class="llmblock">${head}<div class="llm-empty muted">Not run yet.</div></div>`;
  const sm = data.summary || {}, st = perEngine[seg] || {}, you = st[(brands.find((b) => b.isBrand) || {}).name] || { answered: 0, mentioned: 0, cited: 0 };
  if (!you.answered) return `<div class="llmblock err">${head}<div class="llm-empty"><span class="no">⚠ No usable answers</span><div class="muted small" style="margin-top:6px">Fix the model under ⚙️ Settings.</div></div></div>`;
  const mRate = Math.round((you.mentioned / you.answered) * 100), cRate = Math.round((you.cited / you.answered) * 100);
  const visSegs = [{ label: 'Cited', value: you.cited, color: 'var(--good)' }, { label: 'Mentioned', value: Math.max(you.mentioned - you.cited, 0), color: 'var(--s1)' }, { label: 'Absent', value: Math.max(you.answered - you.mentioned, 0), color: 'var(--surface-3)' }];
  const shareSegs = brands.map((b) => ({ label: b.name, value: (st[b.name]?.mentioned) || 0, color: b.color })).filter((s) => s.value > 0);
  const chips = `<div class="llmchips"><span class="lchip">Mention <b>${mRate}%</b></span><span class="lchip">Cited <b>${cRate}%</b></span><span class="lchip">${you.answered} ans</span>${sm.errored ? `<span class="lchip warn">${sm.errored} err</span>` : ''}</div>`;
  return `<div class="llmblock">${head}${chips}<div class="donuts"><div class="donutbox"><div class="dt">Your visibility</div>${donut(visSegs, { center: mRate + '%' })}${dlegend(visSegs)}</div><div class="donutbox"><div class="dt">Share of mentions</div>${donut(shareSegs)}${dlegend(shareSegs.length ? shareSegs : [{ label: 'none', value: 0, color: 'var(--surface-3)' }])}</div></div></div>`;
}
function buildAiTrend(snaps, metric = 'mentionRate') {
  if (!snaps || !snaps.length) return null;
  const byEngine = {}, dateSet = new Set();
  for (const s of snaps) { const day = (s.ts || '').slice(0, 10); if (!day) continue; dateSet.add(day); (byEngine[s.engine] = byEngine[s.engine] || {})[day] = s[metric] ?? 0; }
  const days = [...dateSet].sort(); if (days.length < 2) return null;
  const order = [...SUGGEST_SEGMENTS, 'ai_overview'].filter((e) => byEngine[e]);
  const series = order.map((e) => { const first = days.map((d) => byEngine[e][d]).find((v) => v != null) ?? 0; let last = first; const values = days.map((d) => { if (byEngine[e][d] != null) last = byEngine[e][d]; return last; }); return { name: TREND_LABEL[e] || e, color: TREND_COLOR[e] || 'var(--s1)', values }; });
  return { xLabels: days.map(fmtDate), series };
}
function overallMentionSpark() {
  const snaps = state.project?.aiSnapshots; if (!snaps || !snaps.length) return '';
  const byDay = {}; for (const s of snaps) { const d = (s.ts || '').slice(0, 10); if (!d) continue; (byDay[d] = byDay[d] || []).push(s.mentionRate || 0); }
  const days = Object.keys(byDay).sort(); if (days.length < 2) return '';
  return sparkline(days.map((d) => Math.round(byDay[d].reduce((a, b) => a + b, 0) / byDay[d].length)), 'var(--s2)');
}
function renderComparison(el) {
  el = el || $('#compareOut'); if (!el) return;
  const engines = enginesWithData();
  if (!engines.length) { el.innerHTML = '<p class="muted">No comparison yet. Run the engines from <b>Prompt tracking</b> — or load demo data from <b>Settings</b>.</p>'; return; }
  const youName = state.project?.brandName || 'You';
  const { brands, perEngine, overall, rate, crate } = buildComparison(engines);
  const ranked = [...brands].sort((a, b) => (rate(overall[b.name]) || 0) - (rate(overall[a.name]) || 0));
  const youRank = ranked.findIndex((b) => b.isBrand) + 1, youO = overall[youName] || { answered: 0, mentioned: 0, cited: 0 };
  const tile = (l, v, sub) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="foot"><span class="sub">${sub || ''}</span></div></div>`;
  const kpis = `<div class="kpis">${tile('Engines run', `${engines.length}/4`, engines.map((e) => e.label).join(', '))}${tile('Your mention rate', (rate(youO) ?? 0) + '%', `named in ${youO.mentioned} of ${youO.answered}`)}${tile('Your citation rate', (crate(youO) ?? 0) + '%', `linked in ${youO.cited} answers`)}${tile('Your rank', youRank ? '#' + youRank : '—', `of ${brands.length} brands`)}</div>`;
  const llm = `<div class="viz"><h3>By engine <span class="muted" style="font-weight:500">— your visibility &amp; share of mentions per LLM</span></h3><div class="llmgrid">${SUGGEST_SEGMENTS.map((seg) => engineBlock(seg, brands, perEngine)).join('')}</div></div>`;
  const gcats = engines.map((e) => e.label);
  const gment = engines.map((e) => { const st = perEngine[e.seg][youName]; return st && st.answered ? Math.round(st.mentioned / st.answered * 100) : 0; });
  const gcite = engines.map((e) => { const st = perEngine[e.seg][youName]; return st && st.answered ? Math.round(st.cited / st.answered * 100) : 0; });
  const gseries = [{ name: 'Mentioned', color: 'var(--s1)', values: gment }, { name: 'Cited', color: 'var(--good)', values: gcite }];
  const grouped = `<div class="viz"><h3>Mentioned vs cited by engine <span class="muted" style="font-weight:500">— you</span></h3>${legend(gseries.map((s) => ({ label: s.name, color: s.color })))}<div class="chartbox">${vGroupedBars(gcats, gseries)}</div></div>`;
  const lbMax = Math.max(...brands.map((b) => rate(overall[b.name]) || 0), 1);
  const lb = `<div class="viz"><h3>Who the AIs name most <span class="muted" style="font-weight:500">(all engines combined)</span></h3><div class="hbars">${ranked.map((b) => { const v = rate(overall[b.name]) || 0; return `<div class="hbar"><div class="nm">${esc(b.name)}${b.isBrand ? ' <span class="tag-you">you</span>' : ''}</div><div class="track"><div class="fill" style="width:${Math.max(v / lbMax * 100, 2)}%;background:${b.color}"></div></div><div class="val">${v}%</div></div>`; }).join('')}</div></div>`;
  const cols = [...engines.map((e) => ({ key: e.seg, label: e.label })), { key: '__all', label: 'Overall' }];
  const cellVal = (bn, ck) => ck === '__all' ? rate(overall[bn]) : rate(perEngine[ck][bn]);
  const heat = `<div class="viz"><h3>Mention-rate heatmap <span class="muted" style="font-weight:500">— brand × engine</span></h3><div class="heatwrap"><table class="heat"><thead><tr><th>Brand</th>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${brands.map((b) => `<tr><td class="bname"><span class="dotc" style="background:${b.color}"></span>${esc(b.name)}${b.isBrand ? ' <span class="tag-you">you</span>' : ''}</td>${cols.map((c) => { const v = cellVal(b.name, c.key), hc = heatCell(v); return `<td class="hcell" style="background:${hc.bg};color:${hc.fg}">${v == null ? '—' : v + '%'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  el.innerHTML = kpis + llm + grouped + lb + heat;
}
function renderOverview(el) {
  el = el || $('#overviewOut'); if (!el) return;
  if (!state.project) { el.innerHTML = '<p class="muted">Open or create a project first.</p>'; return; }
  const engines = enginesWithData(), rank = state.project.rankResults;
  if (!engines.length && !(rank && rank.summary)) { el.innerHTML = '<p class="muted">No data yet. Run the AI engines, or load demo data from <b>Settings</b>.</p>'; return; }
  const youName = state.project.brandName || 'You';
  const tile = (l, v, sub, spark) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="foot">${spark || ''}<span class="sub">${sub || ''}</span></div></div>`;
  let html = '';
  if (engines.length) {
    const { brands, overall, perEngine, rate, crate } = buildComparison(engines);
    const youO = overall[youName] || { answered: 0, mentioned: 0, cited: 0 };
    const ranked = [...brands].sort((a, b) => (rate(overall[b.name]) || 0) - (rate(overall[a.name]) || 0));
    const youRank = ranked.findIndex((b) => b.isBrand) + 1;
    let best = null; for (const e of engines) { const st = perEngine[e.seg][youName], r = st && st.answered ? Math.round(st.mentioned / st.answered * 100) : 0; if (!best || r > best.r) best = { label: e.label, r }; }
    html += `<div class="kpis">${tile('AI engines run', `${engines.length}/4`, engines.map((e) => e.label).join(', '))}${tile('Overall mention rate', (rate(youO) ?? 0) + '%', `named in ${youO.mentioned} of ${youO.answered}`, overallMentionSpark())}${tile('Overall citation rate', (crate(youO) ?? 0) + '%', `linked in ${youO.cited} answers`)}${tile('Your rank', youRank ? '#' + youRank : '—', `of ${brands.length} brands · best on ${best ? best.label : '—'}`)}</div>`;
    const trend = buildAiTrend(state.project.aiSnapshots, 'mentionRate');
    if (trend) html += `<div class="viz"><h3>Mention rate over time <span class="muted" style="font-weight:500">— per AI engine</span></h3>${legend(trend.series.map((s) => ({ label: s.name, color: s.color, line: true })))}<div class="chartbox">${lineChart(trend.series, trend.xLabels)}</div></div>`;
    const cats = engines.map((e) => e.label);
    const mentVals = engines.map((e) => { const st = perEngine[e.seg][youName]; return st && st.answered ? Math.round(st.mentioned / st.answered * 100) : 0; });
    const citeVals = engines.map((e) => { const st = perEngine[e.seg][youName]; return st && st.answered ? Math.round(st.cited / st.answered * 100) : 0; });
    const gs = [{ name: 'Mentioned', color: 'var(--s1)', values: mentVals }, { name: 'Cited', color: 'var(--good)', values: citeVals }];
    html += `<div class="viz"><h3>Mentioned vs cited <span class="muted" style="font-weight:500">— you, by engine</span></h3>${legend(gs.map((s) => ({ label: s.name, color: s.color })))}<div class="chartbox">${vGroupedBars(cats, gs)}</div></div>`;
    const lbMax = Math.max(...brands.map((b) => rate(overall[b.name]) || 0), 1);
    html += `<div class="viz"><h3>Who the AIs name most</h3><div class="hbars">${ranked.map((b) => { const v = rate(overall[b.name]) || 0; return `<div class="hbar"><div class="nm">${esc(b.name)}${b.isBrand ? ' <span class="tag-you">you</span>' : ''}</div><div class="track"><div class="fill" style="width:${Math.max(v / lbMax * 100, 2)}%;background:${b.color}"></div></div><div class="val">${v}%</div></div>`; }).join('')}</div></div>`;
  }
  if (rank && rank.summary) {
    const s = rank.summary;
    const buckets = [{ label: '#1–3', n: s.top3, color: 'var(--good)' }, { label: '#4–10', n: s.top10 - s.top3, color: 'var(--s1)' }, { label: '#11–20', n: s.top20 - s.top10, color: 'var(--s3)' }, { label: '#21–100', n: s.found - s.top20, color: 'var(--neutralbar)' }, { label: 'Not ranking', n: s.tracked - s.found, color: 'var(--surface-3)' }];
    const bmax = Math.max(...buckets.map((b) => b.n), 1);
    html += `<div class="viz"><h3>Google rankings <span class="muted" style="font-weight:500">— organic positions</span></h3><div class="kpis" style="margin:8px 0 12px">${tile('Avg. position', s.avgPosition ?? '—', s.avgPosition ? 'when you rank' : 'not ranking yet')}${tile('Visibility', (s.visibility ?? 0) + '%', 'click-weighted share')}${tile('First page', s.top10, `of ${s.tracked} keywords`)}${tile('Top 3', s.top3, `${s.improved || 0}↑ ${s.declined || 0}↓ since last`)}</div><div class="hbars">${buckets.map((b) => hbar(b.label, b.n, bmax, { color: b.color, val: b.n })).join('')}</div><p class="muted small" style="margin-top:8px">Open <b>Keyword ranking</b> for the full keyword table.</p></div>`;
  }
  el.innerHTML = html;
}

/* ── AI tracking (streaming) ─────────────────────────────────────────────────── */
function aiGuard(statusSel) {
  if (!state.project) { if (statusSel) $(statusSel).innerHTML = '<span class="no">Scan a website &amp; generate prompts first.</span>'; return false; }
  if (!aiState.configured) { if (statusSel) $(statusSel).innerHTML = '<span class="no">Connect DataForSEO (⚙️ Settings).</span>'; openSettings(); return false; }
  if (!state.project.prompts?.length) { if (statusSel) $(statusSel).innerHTML = '<span class="no">Generate prompts first.</span>'; return false; }
  return true;
}
function trackEngineOnce(seg, onStatus) {
  return new Promise((resolve) => {
    const meta = SEG_META[seg];
    const es = new EventSource(`/api/projects/${state.project.id}/ai/llm/track?platform=${encodeURIComponent(seg)}`);
    const say = (m) => { if (onStatus) onStatus(m); const el = $('#runAllStatus'); if (el) el.innerHTML = m; };
    es.addEventListener('start', (ev) => { const d = JSON.parse(ev.data); say(`<span class="spin"></span> ${meta.label}: asking ${esc(d.model)} ${d.total} prompts…`); });
    es.addEventListener('progress', (ev) => { const d = JSON.parse(ev.data); say(`<span class="spin"></span> ${meta.label}: ${d.done}/${d.total} prompts…`); });
    es.addEventListener('done', (ev) => { const d = JSON.parse(ev.data); es.close(); state.project[meta.field] = d.results; afterResults(); resolve({ ok: true }); });
    es.addEventListener('error', (ev) => { es.close(); let m = 'request failed'; try { m = JSON.parse(ev.data).error; } catch {} resolve({ ok: false, error: m, seg }); });
  });
}
function aiovOnce(onStatus) {
  return new Promise((resolve) => {
    const acc = [];
    const es = new EventSource(`/api/projects/${state.project.id}/ai/overview/track`);
    const say = (m) => { if (onStatus) onStatus(m); const el = $('#aiovStatus'); if (el) el.innerHTML = m; };
    es.addEventListener('start', (ev) => { const d = JSON.parse(ev.data); say(`<span class="spin"></span> AI Overview: searching Google for ${d.total} prompts…`); });
    es.addEventListener('progress', (ev) => { const d = JSON.parse(ev.data); acc.push(d.row); say(`<span class="spin"></span> AI Overview: ${d.done}/${d.total}…`); });
    es.addEventListener('screenshot', (ev) => { const d = JSON.parse(ev.data); const row = acc.find((r) => r.promptId === d.promptId); if (row) row.screenshotUrl = d.url; });
    es.addEventListener('done', (ev) => { const d = JSON.parse(ev.data); es.close(); state.project.aiovResults = d.results; afterResults(); resolve({ ok: true }); });
    es.addEventListener('error', (ev) => { es.close(); let m = 'AI Overview failed'; try { m = JSON.parse(ev.data).error; } catch {} resolve({ ok: false, error: m }); });
  });
}
async function runAllEngines() {
  if (!aiGuard('#runAllStatus')) return;
  const btn = $('#runAllBtn'); btn.disabled = true; const failed = [];
  if (aiState.configured) await aiovOnce();
  for (const seg of SUGGEST_SEGMENTS) { const r = await trackEngineOnce(seg); if (!r.ok) failed.push(`${SEG_META[seg].label} (${r.error})`); }
  btn.disabled = false;
  $('#runAllStatus').innerHTML = failed.length ? `done — ${failed.length} engine(s) failed: <span class="no">${esc(failed.join('; '))}</span>` : 'done — all engines compared ✓';
}
function runAiov() {
  if (!aiGuard('#aiovStatus')) return; $('#aiovGoBtn').disabled = true;
  aiovOnce().then((r) => { $('#aiovGoBtn').disabled = false; const s = state.project.aiovResults?.summary; $('#aiovStatus').textContent = r.ok && s ? `done — ${s.present}/${s.prompts} AI Overviews` : (r.error || 'done'); });
}
function runLlm(platform) {
  const seg = platform === 'gemini' ? 'gemini' : 'chat_gpt';
  const st = seg === 'gemini' ? '#geminiStatus' : '#gptStatus', btn = seg === 'gemini' ? '#geminiGoBtn' : '#gptGoBtn';
  if (!aiGuard(st)) return; $(btn).disabled = true;
  trackEngineOnce(seg, (m) => { $(st).innerHTML = m; }).then((r) => { $(btn).disabled = false; const s = state.project[SEG_META[seg].field]?.summary; $(st).textContent = r.ok && s ? `done — named in ${s.mentioned}/${s.answered}` : (r.error || 'done'); });
}
async function loadAi() {
  if (!state.project) return;
  try {
    const d = await api(`/api/projects/${state.project.id}/ai`);
    aiState.configured = d.configured; aiState.config = d.config; fillAiConfig(d.config);
    state.project.aiovResults = d.overview || state.project.aiovResults;
    state.project.gptResults = d.chatgpt || state.project.gptResults;
    state.project.geminiResults = d.gemini || state.project.geminiResults;
    state.project.claudeResults = d.claude || state.project.claudeResults;
    state.project.perplexityResults = d.perplexity || state.project.perplexityResults;
    state.project.aiSnapshots = d.aiSnapshots || state.project.aiSnapshots || [];
    if (d.rankResults) state.project.rankResults = d.rankResults;
    updateNav();
  } catch {}
}
function fillAiConfig(c) {
  if (!c) return; const set = (id, v) => { const el = $(id); if (el != null && v != null) el.value = v; };
  set('#ai_location', c.location); set('#ai_language', c.language); set('#ai_device', c.device);
  set('#ai_gptModel', c.gptModel); set('#ai_geminiModel', c.geminiModel); set('#ai_claudeModel', c.claudeModel); set('#ai_perplexityModel', c.perplexityModel);
  if ($('#ai_webSearch')) $('#ai_webSearch').checked = c.webSearch !== false;
  if ($('#ai_screenshots')) $('#ai_screenshots').checked = c.screenshots !== false;
}
async function saveAiConfig() {
  if (!state.project) { $('#aiCfgStatus').innerHTML = '<span class="no">Open or create a project first.</span>'; return; }
  const body = { location: $('#ai_location').value, language: $('#ai_language').value, device: $('#ai_device').value, gptModel: $('#ai_gptModel').value.trim(), geminiModel: $('#ai_geminiModel').value.trim(), claudeModel: $('#ai_claudeModel').value.trim(), perplexityModel: $('#ai_perplexityModel').value.trim(), webSearch: $('#ai_webSearch').checked, screenshots: $('#ai_screenshots').checked };
  $('#aiCfgStatus').innerHTML = '<span class="spin"></span> saving…';
  try { const d = await api(`/api/projects/${state.project.id}/ai/config`, { method: 'PUT', body: JSON.stringify(body) }); aiState.config = d.config; $('#aiCfgStatus').textContent = 'saved ✓'; }
  catch (e) { $('#aiCfgStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}
async function loadModels() {
  $('#modelsStatus').innerHTML = '<span class="spin"></span> asking DataForSEO…';
  try {
    const d = await api('/api/ai/models');
    if (!d.configured) { $('#modelsStatus').innerHTML = '<span class="no">Connect DataForSEO first.</span>'; return; }
    const map = { chat_gpt: 'dl_gpt', gemini: 'dl_gemini', claude: 'dl_claude', perplexity: 'dl_perplexity' }; let total = 0;
    for (const [plat, dlId] of Object.entries(map)) { const list = d.models[plat] || []; total += list.length; const dl = $('#' + dlId); if (dl) dl.innerHTML = list.map((m) => `<option value="${esc(m)}">`).join(''); }
    const empties = Object.entries(d.models).filter(([, v]) => !v.length).map(([k]) => ENGINE_LABEL[k]);
    $('#modelsStatus').innerHTML = total ? `✓ loaded.${empties.length ? ` <span class="no">None for: ${esc(empties.join(', '))}.</span>` : ''}` : '<span class="no">No models returned.</span>';
  } catch (e) { $('#modelsStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}

/* ── Google rank tracking + Semrush ──────────────────────────────────────────── */
function renderDfsBanner(d) {
  rankState.configured = d.configured; aiState.configured = aiState.configured || d.configured;
  const html = d.configured ? `<b>✓ DataForSEO connected</b> <span class="muted">(${esc(d.login || 'account')}, ${d.source})</span> — live checks ready.` : `<b>Connect DataForSEO to run live checks.</b> Add your login &amp; password in <button class="linkbtn" onclick="openSettings()">⚙️ Settings</button>.`;
  for (const id of ['#rankConnBar', '#dfsConnBar']) { const bar = $(id); if (bar) { bar.className = 'hint'; bar.innerHTML = html; } }
}
async function loadDfsStatus() { try { renderDfsBanner(await api('/api/dataforseo')); } catch {} }
async function loadRanks() {
  if (!state.project) return;
  try {
    const d = await api(`/api/projects/${state.project.id}/ranks`);
    renderDfsBanner(d);
    if (d.config?.location) $('#rankLocation').value = d.config.location;
    if (d.config?.language) $('#rankLanguage').value = d.config.language;
    const kws = d.trackedKeywords || []; if (kws.length && !$('#rankKeywords').value.trim()) $('#rankKeywords').value = kws.join('\n');
    updateRankKwCount();
    if (d.results) { state.project.rankResults = d.results; renderRanks(d.results, d.snapshots || []); }
  } catch {}
  loadSemrush();
}
function updateRankKwCount() {
  const n = $('#rankKeywords').value.split('\n').map((s) => s.trim()).filter(Boolean).length;
  $('#rankKwCount').textContent = n ? `(${n} keyword${n === 1 ? '' : 's'} · from ~$${(n * RANK_COST_PER_KW).toFixed(2)}/check)` : '';
}
async function saveDfs() {
  const login = $('#dfs_login').value.trim(), password = $('#dfs_password').value.trim();
  if (!login || !password) { $('#dfsStatus').innerHTML = '<span class="no">Enter both login and password.</span>'; return; }
  $('#saveDfsBtn').disabled = true; $('#dfsStatus').innerHTML = '<span class="spin"></span> testing…';
  try {
    const d = await api('/api/dataforseo', { method: 'POST', body: JSON.stringify({ login, password }) });
    if (d.error) $('#dfsStatus').innerHTML = `<span class="no">${esc(d.error)}</span>`;
    else if (d.account?.ok) { const bal = d.account.balance != null ? ` · balance $${Number(d.account.balance).toFixed(2)}` : ''; $('#dfsStatus').innerHTML = `<span class="chk">✓ connected${esc(bal)}</span>`; $('#dfs_password').value = ''; rankState.configured = true; aiState.configured = true; if (state.project) await loadRanks(); else await loadDfsStatus(); }
    else $('#dfsStatus').textContent = d.configured ? 'saved' : 'not configured';
  } catch (e) { $('#dfsStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
  $('#saveDfsBtn').disabled = false;
}
async function saveRankConfig() {
  if (!state.project) return;
  const keywords = $('#rankKeywords').value.split('\n').map((s) => s.trim()).filter(Boolean);
  try { await api(`/api/projects/${state.project.id}/ranks/config`, { method: 'PUT', body: JSON.stringify({ keywords, location: $('#rankLocation').value, language: $('#rankLanguage').value }) }); $('#rankStatus').textContent = `saved ${keywords.length} keywords`; }
  catch (e) { $('#rankStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}
function checkGoogleRanks() {
  if (!state.project) { $('#rankStatus').innerHTML = '<span class="no">Create a project first (start in Chat).</span>'; return; }
  if (!rankState.configured) { $('#rankStatus').innerHTML = '<span class="no">Connect DataForSEO first (⚙️ Settings).</span>'; openSettings(); return; }
  const keywords = $('#rankKeywords').value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!keywords.length) { $('#rankStatus').innerHTML = '<span class="no">Add at least one keyword.</span>'; return; }
  const loc = $('#rankLocation').value, lang = $('#rankLanguage').value;
  $('#rankGoBtn').disabled = true; $('#rankStatus').innerHTML = '<span class="spin"></span> starting…'; saveRankConfig();
  const qs = `keywords=${encodeURIComponent(keywords.join('\n'))}&location=${encodeURIComponent(loc)}&language=${encodeURIComponent(lang)}`;
  const es = new EventSource(`/api/projects/${state.project.id}/ranks/track?${qs}`);
  es.addEventListener('start', (ev) => { const d = JSON.parse(ev.data); $('#rankStatus').innerHTML = `<span class="spin"></span> checking ${d.total} keywords on Google (${esc(d.location)})…`; });
  es.addEventListener('progress', (ev) => { const d = JSON.parse(ev.data); $('#rankStatus').innerHTML = `<span class="spin"></span> ${d.done}/${d.total} keywords checked…`; });
  es.addEventListener('done', (ev) => { const d = JSON.parse(ev.data); es.close(); $('#rankGoBtn').disabled = false; const s = d.results.summary; $('#rankStatus').textContent = `done — ${s.found}/${s.tracked} ranking${d.results.cost ? ` · $${d.results.cost.toFixed(2)}` : ''}`; state.project.rankResults = d.results; renderRanks(d.results, d.snapshots || []); updateNav(); });
  es.addEventListener('error', (ev) => { es.close(); $('#rankGoBtn').disabled = false; let m = 'rank check failed'; try { m = JSON.parse(ev.data).error; } catch {} $('#rankStatus').innerHTML = `<span class="no">${esc(m)}</span>`; });
}
function posCell(k) {
  if (k.position == null) return '<span class="muted">not in top 100</span>';
  let chg = '';
  if (k.change != null && k.change !== 0) { const up = k.change > 0; chg = ` <span class="delta ${up ? 'up' : 'down'}" style="margin-left:4px">${up ? '▲' : '▼'} ${Math.abs(k.change)}</span>`; }
  else if (k.change === 0) chg = ' <span class="delta flat">●</span>'; else if (k.prevPosition == null) chg = ' <span class="muted small">new</span>';
  const cls = k.position <= 3 ? 'good' : k.position <= 10 ? '' : 'faint';
  return `<b class="rankpos ${cls}" style="font-variant-numeric:tabular-nums">#${k.position}</b>${chg}`;
}
function prettyUrl(u) { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, '').slice(0, 48); } catch { return (u || '').slice(0, 48); } }
function rankUrlCell(k) {
  if (!k.found) return '<span class="muted small">—</span>';
  if (k.url && !/google\.com\/goto/.test(k.url)) return `<a href="${esc(k.url)}" target="_blank" rel="noopener" class="small">${esc(prettyUrl(k.url))}</a>`;
  if (k.displayUrl) return `<span class="small" style="color:var(--ink-soft)">${esc(k.displayUrl.slice(0, 52))}</span>`;
  return '<span class="muted small">—</span>';
}
function renderRanks(results, snapshots) {
  const box = $('#rankOut'); if (!box) return; const s = results.summary, snaps = snapshots || [];
  const tile = (l, v, spark, sub) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="foot">${spark || ''}<span class="sub">${sub || ''}</span></div></div>`;
  const visH = snaps.map((x) => x.visibility).filter((x) => typeof x === 'number'), t10H = snaps.map((x) => x.top10).filter((x) => typeof x === 'number');
  const kpis = `<div class="kpis">${tile('Avg. position', s.avgPosition ?? '—', '', s.avgPosition ? 'lower = better' : 'not ranking yet')}${tile('Visibility', s.visibility + '%', sparkline(visH, 'var(--s2)'), 'click-weighted share')}${tile('Top 3', s.top3, '', `of ${s.tracked}`)}${tile('Top 10', s.top10, sparkline(t10H, 'var(--s3)'), 'first page')}${tile('Ranking', `${s.found}/${s.tracked}`, '', `${s.improved}↑ ${s.declined}↓`)}</div>`;
  let trend = '';
  if (snaps.length > 1) { const labels = snaps.map((x) => fmtDate(x.ts)); const series = [{ name: 'Top 10', color: 'var(--s1)', values: snaps.map((x) => x.top10 || 0) }, { name: 'Top 3', color: 'var(--s2)', values: snaps.map((x) => x.top3 || 0) }]; trend = `<div class="viz"><h3>Ranking progress over time</h3>${legend(series.map((x) => ({ label: x.name, color: x.color, line: true })))}<div class="chartbox">${lineChartCount(series, labels)}</div></div>`; }
  const buckets = [{ label: '#1–3', n: s.top3, color: 'var(--good)' }, { label: '#4–10', n: s.top10 - s.top3, color: 'var(--s1)' }, { label: '#11–20', n: s.top20 - s.top10, color: 'var(--s3)' }, { label: '#21–100', n: s.found - s.top20, color: 'var(--neutralbar)' }, { label: 'Not ranking', n: s.tracked - s.found, color: 'var(--surface-3)' }];
  const bmax = Math.max(...buckets.map((b) => b.n), 1);
  const dist = `<div class="viz"><h3>Where your keywords rank</h3><div class="hbars">${buckets.map((b) => hbar(b.label, b.n, bmax, { color: b.color, val: b.n })).join('')}</div></div>`;
  const rows = [...results.keywords].sort((a, b) => { if (a.position == null && b.position == null) return 0; if (a.position == null) return 1; if (b.position == null) return -1; return a.position - b.position; });
  const table = `<div class="viz"><h3>Keyword positions <span class="muted" style="font-weight:500">· ${esc(results.location)}, ${esc(results.language)}</span></h3><div style="max-height:460px;overflow:auto"><table class="ranktable"><tr><th>Keyword</th><th>Position</th><th>Ranking URL</th><th>Top competitor</th></tr>${rows.map((k) => `<tr><td><b>${esc(k.keyword)}</b></td><td>${posCell(k)}</td><td>${rankUrlCell(k)}</td><td>${k.topCompetitor ? `${esc(k.topCompetitor.name)} <span class="muted">#${k.topCompetitor.position}</span>` : '<span class="muted">—</span>'}</td></tr>`).join('')}</table></div><p class="muted small" style="margin-top:6px">Checked ${fmtDate(results.ts)} · organic positions.</p></div>`;
  box.innerHTML = kpis + trend + dist + table;
}
function renderSemBanner(d) {
  semState.configured = d.configured;
  const html = d.configured ? `<b>✓ Semrush connected</b> <span class="muted">(${esc(d.key || 'key')}, ${d.source})</span> — keyword data ready.` : `<b>Connect Semrush for keyword data.</b> Add your API key in <button class="linkbtn" onclick="openSettings()">⚙️ Settings</button>.`;
  for (const id of ['#semConnBar', '#semConnBarModal']) { const bar = $(id); if (bar) { bar.className = 'hint'; bar.innerHTML = html; } }
}
async function loadSemStatus() { try { renderSemBanner(await api('/api/semrush')); } catch {} }
async function loadSemrush() {
  if (!state.project) return;
  try { const d = await api(`/api/projects/${state.project.id}/semrush`); renderSemBanner(d); if (d.keywords) state.project.semrushKeywords = d.keywords; renderSem(d); } catch {}
}
async function saveSemrush() {
  const key = $('#sem_key').value.trim(); if (!key) { $('#semStatus').innerHTML = '<span class="no">Paste your Semrush API key.</span>'; return; }
  $('#saveSemBtn').disabled = true; $('#semStatus').innerHTML = '<span class="spin"></span> testing…';
  try { const d = await api('/api/semrush', { method: 'POST', body: JSON.stringify({ key }) }); if (d.account?.ok) { $('#semStatus').innerHTML = '<span class="chk">✓ connected</span>'; $('#sem_key').value = ''; semState.configured = true; renderSemBanner(d); } else $('#semStatus').innerHTML = `<span class="no">${esc(d.error || 'not configured')}</span>`; }
  catch (e) { $('#semStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; }
  $('#saveSemBtn').disabled = false;
}
function semGuard() {
  if (!state.project) { $('#semActStatus').innerHTML = '<span class="no">Create a project first.</span>'; return false; }
  if (!semState.configured) { $('#semActStatus').innerHTML = '<span class="no">Connect Semrush first (⚙️ Settings).</span>'; openSettings(); return false; }
  return true;
}
async function semPost(path, body, label) {
  if (!semGuard()) return null; $('#semActStatus').innerHTML = `<span class="spin"></span> ${esc(label)}…`;
  try { const d = await api(`/api/projects/${state.project.id}/semrush/${path}`, { method: 'POST', body: JSON.stringify(body || {}) }); $('#semActStatus').textContent = 'done'; await loadSemrush(); return d; }
  catch (e) { $('#semActStatus').innerHTML = `<span class="no">${esc(e.message)}</span>`; return null; }
}
const semEnrich = () => semPost('keywords', { related: true }, 'fetching keyword metrics');
const semRanks = () => semPost('ranks', {}, 'fetching organic rankings');
const semCompare = () => semPost('compare', {}, 'comparing domains');
function renderSem(d) {
  const box = $('#semOut'); if (!box) return; let html = '';
  const kw = d.keywords;
  if (kw?.keywords?.length) { const rows = kw.keywords.filter((k) => !k.error).slice().sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1)); html += `<div style="margin-bottom:16px"><b class="small">Keyword metrics</b> <span class="muted small">(${rows.length}${kw.country ? ` · ${String(kw.country).toUpperCase()}` : ''})</span><table class="semtbl"><thead><tr><th>Keyword</th><th>Volume</th><th>Difficulty</th><th>CPC</th><th>Intent</th></tr></thead><tbody>${rows.map((k) => `<tr><td>${esc(k.phrase)}</td><td>${n0(k.volume)}</td><td>${k.difficulty == null ? '—' : esc(String(k.difficulty))}</td><td>${money(k.cpc)}</td><td class="muted">${esc(k.intent || '—')}</td></tr>`).join('')}</tbody></table></div>`; }
  const rk = d.ranks;
  if (rk?.rows?.length) { const rows = rk.rows.slice().sort((a, b) => (a.position ?? 999) - (b.position ?? 999)).slice(0, 100); html += `<div style="margin-bottom:16px"><b class="small">Your organic rankings</b> <span class="muted small">(${esc(rk.domain)} · ${rows.length})</span><table class="semtbl"><thead><tr><th>#</th><th>Keyword</th><th>Volume</th><th>Traffic</th></tr></thead><tbody>${rows.map((k) => `<tr><td><b>${k.position ?? '—'}</b></td><td>${esc(k.keyword)}</td><td>${n0(k.volume)}</td><td>${n0(k.traffic)}</td></tr>`).join('')}</tbody></table></div>`; }
  const cmp = d.compare;
  if (cmp?.rows?.length) html += `<div><b class="small">Brand vs competitors</b><table class="semtbl"><thead><tr><th>Domain</th><th>Rank</th><th>Keywords</th><th>Est. traffic</th></tr></thead><tbody>${cmp.rows.map((r) => `<tr${r.isBrand ? ' style="font-weight:600;background:var(--accent-soft)"' : ''}><td>${esc(r.domain)}${r.isBrand ? ' <span class="pill">you</span>' : ''}</td><td>${r.error ? '<span class="no">err</span>' : n0(r.rank)}</td><td>${n0(r.positions)}</td><td>${n0(r.traffic)}</td></tr>`).join('')}</tbody></table></div>`;
  box.innerHTML = html || '<p class="muted">No Semrush data yet. Click <b>Enrich keywords</b>, <b>My organic rankings</b> or <b>Compare vs competitors</b>.</p>';
}

/* ── PDF report (print-to-PDF, all sections in one document) ─────────────────── */
function rptBadge(brand) { if (!brand) return '<span class="rbb none">Not found</span>'; if (brand.cited) return `<span class="rbb cited">Cited${brand.sourceRank ? ` · source #${brand.sourceRank}` : ''}</span>`; if (brand.mentioned) return '<span class="rbb ment">Mentioned</span>'; return '<span class="rbb none">Not mentioned</span>'; }
function rptSources(sources) { if (!sources || !sources.length) return '<div class="rmuted">No sources cited.</div>'; return '<ol class="rsrc">' + sources.slice(0, 15).map((s) => { const tag = s.isBrand ? ' <b class="ryou">[you]</b>' : s.isCompetitor ? ` <b class="rcomp">[${esc(s.competitorName || 'competitor')}]</b>` : ''; return `<li><a href="${esc(s.url)}">${esc(s.label || s.domain || 'source')}</a> <span class="rmuted">${esc(s.domain || '')}</span>${tag}</li>`; }).join('') + '</ol>'; }
function rptAnswerCard(r, kind) {
  if (r.error) return `<div class="rcard"><div class="rq">“${esc(r.prompt)}”</div><div class="rerr">${esc(r.error)}</div></div>`;
  if (kind === 'overview' && !r.present) { const org = r.organic ? ` You rank #${r.organic.position} organically.` : ''; return `<div class="rcard"><div class="rq">“${esc(r.prompt)}”</div><div class="rmuted">No AI Overview shown.${org}</div></div>`; }
  const org = (kind === 'overview' && r.organic) ? `<span class="rmini">Organic #${r.organic.position}</span>` : '';
  const shot = (kind === 'overview' && r.screenshotUrl) ? `<img class="rshot" src="${esc(r.screenshotUrl)}" alt="SERP">` : '';
  return `<div class="rcard"><div class="rq">“${esc(r.prompt)}” <span class="rbd">${rptBadge(r.brand)} ${org}</span></div>${shot}<div class="rans">${mdToHtml(r.answer)}</div><div class="rsrch">Sources</div>${rptSources(r.sources)}</div>`;
}
function buildReportHtml(p) {
  const brand = esc(p.brandName || p.name || 'Your brand'); const sections = [];
  for (const [key, title] of [['aiovResults', 'Google — AI Overview'], ['gptResults', 'ChatGPT'], ['geminiResults', 'Gemini'], ['claudeResults', 'Claude'], ['perplexityResults', 'Perplexity']]) {
    const r = p[key]; if (!r?.results?.length) continue; const s = r.summary || {}; const kind = key === 'aiovResults' ? 'overview' : 'llm';
    const kpis = kind === 'overview' ? `<div class="rkpi"><div class="rl">AI Overviews</div><div class="rv">${s.present}/${s.prompts}</div></div><div class="rkpi"><div class="rl">You mentioned</div><div class="rv">${s.mentionRate}%</div></div><div class="rkpi"><div class="rl">You cited</div><div class="rv">${s.citationRate}%</div></div>` : `<div class="rkpi"><div class="rl">Answered</div><div class="rv">${s.answered}/${s.prompts}</div></div><div class="rkpi"><div class="rl">You mentioned</div><div class="rv">${s.mentionRate}%</div></div><div class="rkpi"><div class="rl">You cited</div><div class="rv">${s.citationRate}%</div></div>`;
    sections.push(`<section class="rbreak"><h2>${title}</h2><div class="rmeta">${esc(r.model || r.location || '')} · checked ${fmtFull(r.ts)}${r.cost ? ` · cost $${r.cost.toFixed(4)}` : ''}</div><div class="rkpis">${kpis}</div>${r.results.map((x) => rptAnswerCard(x, kind)).join('')}</section>`);
  }
  if (p.rankResults?.keywords?.length) {
    const r = p.rankResults, s = r.summary;
    const rows = [...r.keywords].sort((a, c) => (a.position ?? 999) - (c.position ?? 999)).map((k) => `<tr><td>${esc(k.keyword)}</td><td>${k.position == null ? 'not in top 100' : '#' + k.position}</td><td class="rurl">${esc(k.url && !/google\.com\/goto/.test(k.url) ? k.url : (k.displayUrl || '—'))}</td><td>${k.topCompetitor ? `${esc(k.topCompetitor.name)} #${k.topCompetitor.position}` : '—'}</td></tr>`).join('');
    sections.push(`<section class="rbreak"><h2>Google keyword rankings</h2><div class="rmeta">${esc(r.location || '')}, ${esc(r.language || '')} · ${fmtFull(r.ts)}</div><div class="rkpis"><div class="rkpi"><div class="rl">Avg position</div><div class="rv">${s.avgPosition ?? '—'}</div></div><div class="rkpi"><div class="rl">Top 3</div><div class="rv">${s.top3}</div></div><div class="rkpi"><div class="rl">Top 10</div><div class="rv">${s.top10}</div></div><div class="rkpi"><div class="rl">Ranking</div><div class="rv">${s.found}/${s.tracked}</div></div></div><table class="rtbl"><tr><th>Keyword</th><th>Position</th><th>Ranking URL</th><th>Top competitor</th></tr>${rows}</table></section>`);
  }
  if (p.prompts?.length) sections.push(`<section class="rbreak"><h2>Prompts tested <span class="rmuted">(${p.prompts.length})</span></h2><ol class="rlist">${p.prompts.map((pr) => `<li>${esc(pr.text)} <span class="rmuted">${esc(pr.intent || '')}</span></li>`).join('')}</ol></section>`);
  if (!sections.length) sections.push('<section><p class="rmuted">No results yet. Run a check, then download the report.</p></section>');
  const css = `*{box-sizing:border-box}body{font-family:Inter,sans-serif;color:#16140c;margin:0;padding:32px 36px;font-size:13px;line-height:1.5}.rhead{border-bottom:3px solid #1863dc;padding-bottom:14px;margin-bottom:20px}.rhead h1{margin:0 0 4px;font-size:24px}.rlogo{display:inline-block;width:26px;height:26px;background:#1863dc;color:#fff;font-weight:800;text-align:center;line-height:26px;border-radius:7px;margin-right:8px}section{margin:22px 0}h2{font-size:17px;border-bottom:1px solid #e6e1d0;padding-bottom:6px;margin:0 0 10px}.rmeta{color:#8a846d;font-size:11.5px;margin:-4px 0 12px}.rkpis{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0 14px}.rkpi{border:1px solid #e6e1d0;border-radius:10px;padding:9px 14px;min-width:110px}.rkpi .rl{font-size:10px;text-transform:uppercase;color:#8a846d;font-weight:700}.rkpi .rv{font-size:20px;font-weight:800}.rtbl{width:100%;border-collapse:collapse;font-size:12px}.rtbl th,.rtbl td{text-align:left;padding:5px 8px;border-bottom:1px solid #eee7d6;vertical-align:top}.rurl{color:#1863dc;word-break:break-all;max-width:240px}.rlist{padding-left:20px}.rcard{border:1px solid #e6e1d0;border-radius:10px;padding:12px 14px;margin:10px 0;page-break-inside:avoid}.rq{font-weight:700;margin-bottom:8px}.rans{font-size:12px;line-height:1.55}.rans a{color:#1863dc}.rerr{color:#c23526;background:#fbeceb;padding:8px 10px;border-radius:8px}.rsrch{font-size:10px;text-transform:uppercase;color:#8a846d;font-weight:700;margin:10px 0 2px;border-top:1px dashed #e6e1d0;padding-top:8px}.rsrc{padding-left:20px;font-size:11.5px}.rsrc a{color:#1863dc}.rmuted{color:#8a846d}.ryou{color:#1863dc}.rcomp{color:#c23526}.rbb,.rmini{display:inline-block;font-size:10px;font-weight:800;padding:2px 8px;border-radius:999px}.rbb.cited{background:#e2f1e1;color:#2f7a2b}.rbb.ment{background:#dcebfb;color:#1863dc}.rbb.none{background:#eef1f6;color:#8a94a4}.rmini{background:#e7effc;color:#1251b8;margin-left:4px}.rshot{display:block;width:100%;max-width:560px;border:1px solid #e6e1d0;border-radius:8px;margin:4px 0 10px}.rbreak{page-break-before:always}@media print{body{padding:0}@page{margin:16mm 14mm}}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>JustPrompt report — ${brand}</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"><style>${css}</style></head><body><div class="rhead"><h1><span class="rlogo">J</span>${brand} — AI visibility report</h1><div class="rsub">JustPrompt · generated ${fmtFull(new Date().toISOString())}${p.brandDomain ? ' · ' + esc(p.brandDomain) : ''}</div></div>${sections.join('\n')}<script>window.onload=function(){setTimeout(function(){window.focus();window.print();},400);};<\/script></body></html>`;
}
function downloadReport() {
  const p = state.project; if (!p) { alert('Open or create a project first.'); return; }
  const win = window.open('', '_blank'); if (!win) { alert('Allow pop-ups to download the PDF report.'); return; }
  win.document.open(); win.document.write(buildReportHtml(p)); win.document.close();
}

/* ── Settings modal ──────────────────────────────────────────────────────────── */
function openSettings() { $('#settingsModal').classList.remove('hidden'); }
function closeSettings() { $('#settingsModal').classList.add('hidden'); }

/* ── Sidebar / navigation / project loading ──────────────────────────────────── */
const VIEW_TITLE = { chat: 'New analysis', keywords: 'Keyword ranking', prompts: 'Prompt tracking', competitors: 'Competitor analysis', dashboard: 'Dashboard' };
function navTo(view) {
  state.view = view;
  $$('.navitem').forEach((b) => b.classList.toggle('active', b.dataset.nav === view));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  $('#crumb').textContent = VIEW_TITLE[view] || '';
  $('#appshell').classList.remove('mobile-open'); $('#sideScrim').classList.remove('show');
  if (view === 'keywords') loadRanks();
  else if (view === 'prompts') renderDetail($('#detailHost'));
  else if (view === 'competitors') renderComparison($('#compareOut'));
  else if (view === 'dashboard') renderOverview($('#overviewOut'));
  if (view === 'chat') $('#chatInput')?.focus();
}
function hasData(kind) {
  const p = state.project || {};
  if (kind === 'keywords') return !!(p.rankResults?.keywords?.length || p.keywords?.length || p.rawKeywords?.length || p.semrushKeywords);
  if (kind === 'prompts') return !!(p.aiovResults || p.gptResults || p.geminiResults || p.claudeResults || p.perplexityResults);
  if (kind === 'competitors') return !!(p.gptResults || p.geminiResults || p.claudeResults || p.perplexityResults);
  if (kind === 'dashboard') return !!(p.gptResults || p.geminiResults || p.claudeResults || p.perplexityResults || p.aiovResults || p.rankResults);
  return false;
}
function updateNav() {
  $$('.navitem').forEach((b) => { const k = b.dataset.nav; if (k in VIEW_TITLE && k !== 'chat') b.classList.toggle('has-data', hasData(k)); });
  const p = state.project;
  $('#brandChip').innerHTML = p ? (p.brandDomain ? `<img src="${favicon(domOf(p.brandDomain))}" alt="">${esc(p.brandName || domOf(p.brandDomain))}` : esc(p.brandName || p.name || '')) : '';
}
function afterResults() {
  updateNav();
  if (state.view === 'prompts') renderDetail($('#detailHost'));
  else if (state.view === 'competitors') renderComparison($('#compareOut'));
  else if (state.view === 'dashboard') renderOverview($('#overviewOut'));
  if (state.reportCardEl && document.body.contains(state.reportCardEl)) renderComprehensive(state.reportCardEl);
}
async function loadRecent() {
  const { projects } = await api('/api/projects'); state.projects = projects;
  const box = $('#navRecent');
  box.innerHTML = projects.length ? projects.map((p) => `<button class="rec-item ${state.project?.id === p.id ? 'active' : ''}" data-id="${p.id}"><b>${esc(p.brandName || p.name)}</b><small>${p.prompts} prompts · ${p.runs} runs</small></button>`).join('') : '<div class="muted small" style="padding:4px 10px">No projects yet.</div>';
  $$('#navRecent .rec-item').forEach((el) => el.onclick = () => openProject(el.dataset.id));
}
async function openProject(id, { silent = false } = {}) {
  const { project } = await api(`/api/projects/${id}`); state.project = project;
  state.extraClusters = []; state.reportCardEl = null;
  $('#rankKeywords').value = '';
  await loadAi(); await loadRanks();
  updateNav(); await loadRecent();
  if (!silent) { navTo(hasData('dashboard') ? 'dashboard' : 'keywords'); }
}

/* ── Chat engine ─────────────────────────────────────────────────────────────── */
const AV_BOT = 'J', AV_USER = '🧑';
function heroHtml() {
  const ex = [
    { t: 'Scan a website', d: 'justwords.co.uk', q: 'justwords.co.uk' },
    { t: 'Compare rivals', d: 'notion.so vs coda.io', q: 'notion.so vs coda.io' },
    { t: 'Research keywords', d: 'content marketing, seo agency', q: 'content marketing agency, seo services, blog writing' },
  ];
  return `<div class="hero">
    <div class="hlogo">J</div>
    <h1>Track your brand<br>across <span class="hl">every AI answer</span></h1>
    <p>Paste a website, add competitors, or drop in keywords. JustPrompt works out what you mean and builds the report.</p>
    <div class="examples">${ex.map((e) => `<button class="exbtn" data-ex="${esc(e.q)}"><span class="ex-t">${esc(e.t)}</span><span class="ex-d">${esc(e.d)}</span></button>`).join('')}</div>
  </div>`;
}
function ensureThread() {
  const t = $('#chatThread');
  if (t.dataset.started) return;
  t.innerHTML = ''; t.classList.remove('empty'); t.dataset.started = '1';
}
function scrollChat() { const t = $('#chatThread'); t.scrollTop = t.scrollHeight; }
function addUser(text) {
  ensureThread();
  const t = $('#chatThread');
  const d = document.createElement('div'); d.className = 'msg user';
  d.innerHTML = `<div class="av">${AV_USER}</div><div class="bubble">${esc(text).replace(/\n/g, '<br>')}</div>`;
  t.appendChild(d); scrollChat();
}
function addBot(innerHtml = '') {
  ensureThread();
  const t = $('#chatThread');
  const d = document.createElement('div'); d.className = 'msg bot';
  d.innerHTML = `<div class="av">${AV_BOT}</div><div class="bubble"></div>`;
  d.querySelector('.bubble').innerHTML = innerHtml;
  t.appendChild(d); scrollChat();
  return d.querySelector('.bubble');
}
function botSay(html) { return addBot(html); }
function thinking(label = 'Thinking…') { return addBot(`<span class="think"><span class="spin"></span> ${esc(label)}</span>`); }

function extractDomains(text) {
  const re = /((?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9-]{0,62}(?:\.[a-z0-9-]{1,63})+)(\/[^\s,;]*)?/gi;
  const out = []; let m;
  while ((m = re.exec(text))) {
    let host = m[1].replace(/^https?:\/\//, '').replace(/^www\./, '').toLowerCase();
    const parts = host.split('.'); const tld = parts[parts.length - 1];
    if (parts.length < 2) continue; if (!/^[a-z]{2,24}$/.test(tld)) continue;
    if (!out.includes(host)) out.push(host);
  }
  return out;
}
function parseIntent(text) {
  const domains = extractDomains(text);
  const compSignal = /\b(vs\.?|versus|compared?\s*(to|with)|against|competitor(s)?|rival(s)?|benchmark)\b/i.test(text) || domains.length > 1;
  if (domains.length) {
    const mineOnly = domains.length === 1 && !compSignal;
    return { type: 'website', domain: domains[0], competitors: domains.slice(1), mineOnly, compSignal };
  }
  if (/\b(my|our)\s+(site|website|domain|brand|company)\b/i.test(text) || /\bscan\b/i.test(text)) return { type: 'need-site' };
  const parts = text.split(/[\n,;]+|\s+\/\s+|\s+·\s+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) return { type: 'keywords', keywords: parts };
  return { type: 'keyword', keywords: [text.trim()] };
}

async function ensureProject(url, { competitors = [], brandName = '' } = {}) {
  const adv = { preferFree: $('#preferFree').checked };
  if (competitors.length) adv.competitors = competitors.map((c) => (typeof c === 'string' ? { domain: c, name: c.split('.')[0] } : c));
  if (brandName) adv.brandName = brandName;
  let proj = state.project;
  if (!proj || domOf(proj.brandDomain) !== domOf(url)) proj = state.projects.find((p) => domOf(p.brandDomain) === domOf(url) && domOf(url));
  if (proj && proj.id && (!state.project || state.project.id !== proj.id)) proj = (await api(`/api/projects/${proj.id}`)).project;
  if (proj && proj.id) { const { project } = await api(`/api/projects/${proj.id}`, { method: 'PATCH', body: JSON.stringify({ brandDomain: url, ...adv }) }); state.project = project; }
  else { const { project } = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: domOf(url) || 'site', brandDomain: url, ...adv }) }); state.project = project; }
  state.extraClusters = [];
  return state.project;
}

function handleSubmit(raw) {
  const text = (raw || '').trim(); if (!text) return;
  addUser(text);
  const it = parseIntent(text);
  if (it.type === 'website') startWebsite(it);
  else if (it.type === 'need-site') botSay(`Sure — what's your website? Paste the domain (e.g. <b>justwords.co.uk</b>) and I'll scan it. Add competitors after a <b>vs</b> to compare.`);
  else startKeywords(it.keywords);
}

async function startWebsite(it) {
  const tb = thinking(`Setting up ${esc(it.domain)}…`);
  try {
    await ensureProject(it.domain, { competitors: it.competitors });
    await loadRecent(); updateNav();
    if (it.competitors.length) {
      tb.innerHTML = `Tracking <b>${esc(it.domain)}</b> vs ${it.competitors.map((c) => `<b>${esc(c)}</b>`).join(', ')}. Scanning your site to mine keywords…`;
      runScan(addBot());
    } else {
      tb.innerHTML = `Got <b>${esc(it.domain)}</b>. It's just your site so far — how should I handle competitors?`;
      competitorChoice();
    }
  } catch (e) { tb.innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}
function competitorChoice() {
  const b = addBot(`<div class="choices">
    <button class="choice" data-c="auto"><b>✨ Auto-fetch competitors</b><span>I'll discover rivals while scanning your site.</span></button>
    <button class="choice" data-c="manual"><b>✍️ Add competitors manually</b><span>Type the competitor domains yourself.</span></button>
  </div>`);
  b.querySelector('[data-c="auto"]').onclick = () => { b.innerHTML = 'Auto-discovering competitors while I scan…'; runScan(addBot()); };
  b.querySelector('[data-c="manual"]').onclick = () => manualCompetitors(b);
}
function manualCompetitors(b) {
  b.innerHTML = `<div style="font-weight:700;margin-bottom:8px">Add competitor domains</div>
    <div id="mcRows"></div>
    <div class="kwadd"><input type="text" class="mcInput" placeholder="competitor.com"></div>
    <div class="sc-foot" style="margin:12px -0 0;border:none;background:none;padding:0"><button class="mcAdd ghost small">+ Add another</button><span class="grow"></span><button class="mcGo pin-btn">Scan &amp; continue →</button></div>`;
  const rows = b.querySelector('#mcRows');
  const addRow = (v = '') => { const d = document.createElement('div'); d.className = 'kwadd'; d.innerHTML = `<input type="text" class="mcInput" placeholder="competitor.com" value="${esc(v)}">`; rows.appendChild(d); };
  const first = b.querySelector('.kwadd .mcInput'); // reuse the inline one as row 0
  b.querySelector('.mcAdd').onclick = () => { addRow(); };
  b.querySelector('.mcGo').onclick = async () => {
    const vals = $$('.mcInput', b).map((i) => i.value.trim()).filter(Boolean);
    const comps = vals.map((v) => ({ domain: domOf(v), name: domOf(v).split('.')[0] }));
    try { const { project } = await api(`/api/projects/${state.project.id}`, { method: 'PATCH', body: JSON.stringify({ competitors: comps }) }); state.project = project; } catch {}
    b.innerHTML = comps.length ? `Added ${comps.map((c) => `<b>${esc(c.domain)}</b>`).join(', ')}. Scanning your site…` : 'Scanning your site…';
    runScan(addBot());
  };
}

function runScan(bubble) {
  const max = 150;
  bubble.innerHTML = `<span class="think"><span class="spin"></span> Preparing crawl…</span>`;
  const p = state.project;
  const es = new EventSource(`/api/projects/${p.id}/scan?url=${encodeURIComponent(p.brandDomain)}&max=${max}`);
  es.addEventListener('start', (ev) => { const d = JSON.parse(ev.data); bubble.innerHTML = `<span class="think"><span class="spin"></span> Crawling ${esc(d.startUrl)}…</span>`; });
  es.addEventListener('progress', (ev) => { const d = JSON.parse(ev.data); bubble.innerHTML = `<span class="think"><span class="spin"></span> ${d.phase ? esc(d.phase) : `crawled ${d.crawled} pages (${d.queued} queued)…`}</span>`; });
  es.addEventListener('done', (ev) => {
    const d = JSON.parse(ev.data); es.close();
    state.project.keywords = d.source === 'llm' ? d.keywords : []; state.project.rawKeywords = d.rawKeywords || []; state.project.themes = d.themes || []; state.project.pages = d.pages;
    const nk = (d.counts && d.counts.keywords) || (state.project.keywords.length || state.project.rawKeywords.length);
    bubble.innerHTML = `Scanned <b>${d.counts?.ok ?? ''}${d.counts ? '/' + d.counts.total : ''}</b> pages and found <b>${nk}</b> keyword${nk === 1 ? '' : 's'}, grouped into themes. Pick the clusters and keywords you want to track:`;
    updateNav(); loadRecent();
    stepClusters(addBot());
    maybeAutoVolumes();
  });
  es.addEventListener('error', (ev) => { es.close(); let m = 'scan failed'; try { m = JSON.parse(ev.data).error; } catch {} bubble.innerHTML = `<span class="no">${esc(m)}</span> — you can still type keywords directly.`; });
}

async function startKeywords(list) {
  const phrases = [...new Set(list.map((s) => s.trim()).filter(Boolean))];
  if (!state.project) {
    const tb = thinking('Creating a project for these keywords…');
    try { const { project } = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: phrases[0]?.slice(0, 40) || 'keywords', brandDomain: '', preferFree: $('#preferFree').checked }) }); state.project = project; await loadRecent(); updateNav(); tb.innerHTML = `Added <b>${phrases.length}</b> keyword${phrases.length === 1 ? '' : 's'}. <span class="muted">Tip: paste your website any time to add live Google rank tracking.</span> Pick what to analyse:`; }
    catch (e) { tb.innerHTML = `<span class="no">${esc(e.message)}</span>`; return; }
  } else {
    botSay(`Added <b>${phrases.length}</b> keyword${phrases.length === 1 ? '' : 's'} to <b>${esc(state.project.brandName || domOf(state.project.brandDomain) || 'your project')}</b>. Pick what to analyse:`);
  }
  state.extraClusters.push({ name: 'Your keywords', phrases });
  stepClusters(addBot());
}

/* ── Step: keyword clusters ──────────────────────────────────────────────────── */
function volMap() {
  const m = {}; (state.project?.semrushKeywords?.keywords || []).forEach((k) => { if (k.phrase) m[norm(k.phrase)] = k.volume; });
  return m;
}
function intentMap() {
  const m = {}; (state.project?.keywords || []).forEach((k) => { if (k.phrase) m[norm(k.phrase)] = k.intent; });
  return m;
}
function buildClusters() {
  const vm = volMap(), im = intentMap(), seen = new Set(), clusters = [];
  const push = (name, phrases) => {
    const kws = []; for (const ph of phrases) { const p = String(ph || '').trim(); if (!p || seen.has(norm(p))) continue; seen.add(norm(p)); kws.push({ phrase: p, volume: vm[norm(p)], intent: im[norm(p)] }); }
    if (kws.length) clusters.push({ name, keywords: kws });
  };
  (state.extraClusters || []).forEach((c) => push(c.name, c.phrases));
  const p = state.project || {};
  if (p.themes?.length) { p.themes.forEach((t) => push(t.name || 'Theme', t.keywords || [])); }
  const clean = (p.keywords || []).map((k) => k.phrase);
  const raw = (p.rawKeywords || []).map((k) => k.phrase);
  const rest = (clean.length ? clean : raw).filter((ph) => !seen.has(norm(ph)));
  if (rest.length) push(p.themes?.length ? 'Other keywords' : 'All keywords', rest);
  return clusters;
}
function stepClusters(bubble) {
  const clusters = buildClusters();
  if (!clusters.length) { bubble.innerHTML = `<div class="note warn">No keywords yet. Paste your website to scan it, or type keywords separated by commas.</div>`; return; }
  state.flow = { clusters, selected: new Set(), open: new Set([0]), bubble };
  bubble.innerHTML = `<div class="stepcard" id="clCard">
    <div class="sc-head"><span class="t">🔑 Keyword clusters</span><span class="c" id="clMeta"></span></div>
    <div class="sc-body"><div class="clusters" id="clList"></div>
      <div class="kwadd"><input type="text" id="clAdd" placeholder="Add your own keyword…"><button class="small" id="clAddBtn">Add</button></div>
    </div>
    <div class="sc-foot"><span class="selcount" id="clSel">0 selected</span><span class="grow"></span>
      <button class="ghost small" id="clVol">＋ Add search volume</button>
      <button class="pin-btn" id="clGo" disabled>Analyze keywords →</button></div>
  </div>`;
  renderClusterList();
  $('#clAddBtn', bubble).onclick = () => { const v = $('#clAdd', bubble).value.trim(); if (!v) return; let c = state.flow.clusters.find((x) => x.name === 'Your keywords'); if (!c) { c = { name: 'Your keywords', keywords: [] }; state.flow.clusters.unshift(c); } if (!c.keywords.some((k) => norm(k.phrase) === norm(v))) c.keywords.push({ phrase: v, volume: volMap()[norm(v)] }); state.flow.selected.add(norm(v)); $('#clAdd', bubble).value = ''; renderClusterList(); };
  $('#clAdd', bubble).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#clAddBtn', bubble).click(); } });
  $('#clVol', bubble).onclick = () => fetchVolumes(bubble);
  $('#clGo', bubble).onclick = () => { const sel = selectedPhrases(); if (sel.length) stepPrompts(addBot(), sel); };
}
function selectedPhrases() {
  const out = []; for (const c of state.flow.clusters) for (const k of c.keywords) if (state.flow.selected.has(norm(k.phrase))) out.push(k.phrase); return [...new Set(out)];
}
function renderClusterList() {
  const f = state.flow, list = $('#clList', f.bubble); if (!list) return;
  const total = f.clusters.reduce((a, c) => a + c.keywords.length, 0);
  $('#clMeta', f.bubble).textContent = `${f.clusters.length} clusters · ${total} keywords`;
  list.innerHTML = f.clusters.map((c, ci) => {
    const selN = c.keywords.filter((k) => f.selected.has(norm(k.phrase))).length;
    const open = f.open.has(ci);
    const body = open ? `<div class="cl-body">${c.keywords.map((k) => `<label class="kwrow"><input type="checkbox" data-ci="${ci}" data-ph="${esc(k.phrase)}" ${f.selected.has(norm(k.phrase)) ? 'checked' : ''}><span>${esc(k.phrase)}${k.intent ? `<span class="ki">${esc(k.intent)}</span>` : ''}</span><span class="kv">${k.volume != null ? `<span class="vol">${n0(k.volume)}</span>/mo` : '—'}</span></label>`).join('')}</div>` : '';
    return `<div class="cluster ${open ? 'open' : ''}" data-ci="${ci}">
      <div class="cl-head" data-toggle="${ci}"><span class="caret">▸</span><span class="cl-name">${esc(c.name)}</span>${selN ? `<span class="cl-sel">${selN} picked</span>` : ''}<span class="cl-count">${c.keywords.length} kw</span><button class="cl-analyze ghost" data-all="${ci}">Analyze all</button></div>${body}</div>`;
  }).join('');
  $$('[data-toggle]', list).forEach((el) => el.onclick = (e) => { if (e.target.closest('[data-all]')) return; const ci = +el.dataset.toggle; if (f.open.has(ci)) f.open.delete(ci); else f.open.add(ci); renderClusterList(); });
  $$('[data-all]', list).forEach((btn) => btn.onclick = (e) => { e.stopPropagation(); const ci = +btn.dataset.all; const c = f.clusters[ci]; const allSel = c.keywords.every((k) => f.selected.has(norm(k.phrase))); c.keywords.forEach((k) => { if (allSel) f.selected.delete(norm(k.phrase)); else f.selected.add(norm(k.phrase)); }); if (!allSel) f.open.add(ci); renderClusterList(); });
  $$('input[type=checkbox]', list).forEach((cb) => cb.onchange = () => { const ph = cb.dataset.ph; if (cb.checked) f.selected.add(norm(ph)); else f.selected.delete(norm(ph)); updateClSel(); });
  updateClSel();
}
function updateClSel() {
  const f = state.flow; const n = selectedPhrases().length;
  $('#clSel', f.bubble).innerHTML = `<b>${n}</b> selected`;
  const go = $('#clGo', f.bubble); go.disabled = !n; go.textContent = n ? `Analyze ${n} keyword${n === 1 ? '' : 's'} →` : 'Analyze keywords →';
  // refresh "picked" counts on headers without full rebuild
  $$('.cluster', f.bubble).forEach((el) => { const ci = +el.dataset.ci; const c = f.clusters[ci]; const selN = c.keywords.filter((k) => f.selected.has(norm(k.phrase))).length; const tag = el.querySelector('.cl-sel'); if (tag) tag.textContent = selN ? `${selN} picked` : ''; });
}
async function fetchVolumes(bubble) {
  if (!semState.configured) { botSay(`To pull search volume I need a <b>Semrush</b> API key. Add it under ⚙️ Settings, then click “Add search volume” again.`); openSettings(); return; }
  const btn = $('#clVol', bubble); btn.disabled = true; btn.textContent = 'fetching…';
  const phrases = []; for (const c of state.flow.clusters) for (const k of c.keywords) phrases.push(k.phrase);
  try {
    const d = await api(`/api/projects/${state.project.id}/semrush/keywords`, { method: 'POST', body: JSON.stringify({ keywords: [...new Set(phrases)].slice(0, 100), limit: 100 }) });
    if (d.keywords) state.project.semrushKeywords = d.keywords;
    const vm = volMap(); state.flow.clusters.forEach((c) => c.keywords.forEach((k) => { k.volume = vm[norm(k.phrase)]; }));
    renderClusterList();
  } catch (e) { botSay(`<span class="no">${esc(e.message)}</span>`); }
  btn.disabled = false; btn.textContent = '＋ Add search volume';
}
function maybeAutoVolumes() { /* volumes are opt-in (they cost credits); user clicks "Add search volume" */ }

/* ── Step: prompt picker ─────────────────────────────────────────────────────── */
async function stepPrompts(bubble, phrases) {
  bubble.innerHTML = `<span class="think"><span class="spin"></span> Generating prompts from ${phrases.length} keyword${phrases.length === 1 ? '' : 's'}…</span>`;
  try {
    const count = Math.min(Math.max(phrases.length + 4, 8), 20);
    const out = await api(`/api/projects/${state.project.id}/prompts/generate`, { method: 'POST', body: JSON.stringify({ keywords: phrases.map((p) => ({ phrase: p })), count }) });
    state.project.prompts = out.prompts || [];
    state.pick = { prompts: state.project.prompts.map((p) => ({ ...p })), selected: new Set(state.project.prompts.map((p) => p.id)) };
    bubble.innerHTML = `Here are the prompts real buyers would ask AI assistants — generated from your keywords (your brand is never named, so we see if you're surfaced on your own). Select the ones to track, add your own, then run the check:`;
    renderPrompts(addBot());
  } catch (e) { bubble.innerHTML = `<span class="no">${esc(e.message)}</span>`; }
}
function renderPrompts(bubble) {
  state.pick.bubble = bubble;
  bubble.innerHTML = `<div class="stepcard">
    <div class="sc-head"><span class="t">💬 Prompts to test</span><span class="c" id="ppMeta"></span></div>
    <div class="sc-body"><div class="prompts-pick" id="ppList"></div>
      <div class="kwadd"><input type="text" id="ppAdd" placeholder="Add your own prompt…"><button class="small" id="ppAddBtn">Add</button></div>
    </div>
    <div class="sc-foot"><span class="selcount" id="ppSel"></span><span class="grow"></span><button class="pin-btn" id="ppGo">Check prompts →</button></div>
  </div>`;
  drawPrompts();
  $('#ppAddBtn', bubble).onclick = () => { const v = $('#ppAdd', bubble).value.trim(); if (!v) return; const id = 'p' + Date.now(); state.pick.prompts.push({ id, text: v, intent: 'commercial', keyword: '' }); state.pick.selected.add(id); $('#ppAdd', bubble).value = ''; drawPrompts(); };
  $('#ppAdd', bubble).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#ppAddBtn', bubble).click(); } });
  $('#ppGo', bubble).onclick = () => stepReport(addBot());
}
function drawPrompts() {
  const b = state.pick.bubble, list = $('#ppList', b);
  list.innerHTML = state.pick.prompts.map((p, i) => `<div class="ppick ${state.pick.selected.has(p.id) ? '' : 'off'}" data-id="${esc(p.id)}">
    <input type="checkbox" ${state.pick.selected.has(p.id) ? 'checked' : ''} data-id="${esc(p.id)}">
    <div class="pt"><div class="q">${esc(p.text)}</div><div class="meta"><span class="pill">${esc(p.intent || 'commercial')}</span>${p.keyword ? ` · ${esc(p.keyword)}` : ''}</div></div>
    <button class="btn-x del" data-del="${esc(p.id)}" title="Remove">✕</button></div>`).join('');
  $$('input[type=checkbox]', list).forEach((cb) => cb.onchange = () => { if (cb.checked) state.pick.selected.add(cb.dataset.id); else state.pick.selected.delete(cb.dataset.id); cb.closest('.ppick').classList.toggle('off', !cb.checked); updatePpMeta(); });
  $$('[data-del]', list).forEach((btn) => btn.onclick = () => { const id = btn.dataset.del; state.pick.prompts = state.pick.prompts.filter((p) => p.id !== id); state.pick.selected.delete(id); drawPrompts(); });
  updatePpMeta();
}
function updatePpMeta() {
  const b = state.pick.bubble, n = state.pick.selected.size;
  $('#ppMeta', b).textContent = `${state.pick.prompts.length} prompts`;
  $('#ppSel', b).innerHTML = `<b>${n}</b> selected · ≈ ${money(n * 4 * EST_COST_PER_CALL)} to run 4 engines`;
  const go = $('#ppGo', b); go.disabled = !n; go.textContent = n ? `Check ${n} prompt${n === 1 ? '' : 's'} →` : 'Check prompts →';
}

/* ── Step: comprehensive report ──────────────────────────────────────────────── */
async function savePickedPrompts() {
  const chosen = state.pick.prompts.filter((p) => state.pick.selected.has(p.id) && (p.text || '').trim());
  const out = await api(`/api/projects/${state.project.id}/prompts`, { method: 'PUT', body: JSON.stringify({ prompts: chosen }) });
  state.project.prompts = out.prompts; return out.prompts;
}
async function stepReport(bubble) {
  state.reportCardEl = bubble;
  let prompts;
  try { prompts = await savePickedPrompts(); } catch (e) { bubble.innerHTML = `<span class="no">${esc(e.message)}</span>`; return; }
  if (!prompts.length) { bubble.innerHTML = `<div class="note warn">Select at least one prompt first.</div>`; return; }
  updateNav();
  if (!aiState.configured && !REPORT_ENGINES.some((k) => state.project[ENGINE_FIELD[k]])) {
    bubble.innerHTML = `<div class="note">To run live AI checks I need <b>DataForSEO</b> connected. <div class="toolbar"><button class="small" id="rpSet">Open settings</button><button class="ghost small" id="rpDemo">✨ Load demo instead</button></div></div>`;
    $('#rpSet', bubble).onclick = openSettings; $('#rpDemo', bubble).onclick = loadDemo; return;
  }
  bubble.innerHTML = `<div class="note" id="rpNote"><span class="spin"></span> Asking the AI engines your ${prompts.length} prompts — this streams in live…</div>`;
  const note = (m) => { const el = $('#rpNote', bubble); if (el) el.innerHTML = m; };
  if (aiState.configured) { note(`<span class="spin"></span> Google AI Overview…`); await aiovOnce((m) => note(m)); }
  for (const seg of SUGGEST_SEGMENTS) { note(`<span class="spin"></span> Asking ${SEG_META[seg].label}…`); await trackEngineOnce(seg, (m) => note(m)); }
  renderComprehensive(bubble);
}
function reportEngines() {
  return REPORT_ENGINES.map((k) => ({ key: k, label: TREND_LABEL[k], color: TREND_COLOR[k], data: state.project?.[ENGINE_FIELD[k]] })).filter((e) => e.data && Array.isArray(e.data.results) && e.data.results.length);
}
function promptUnion() {
  const seen = new Map();
  (state.project?.prompts || []).forEach((p) => { if (p.text) seen.set(norm(p.text), p.text); });
  reportEngines().forEach((e) => e.data.results.forEach((r) => { if (r.prompt && !seen.has(norm(r.prompt))) seen.set(norm(r.prompt), r.prompt); }));
  return [...seen.values()];
}
function findRow(engKey, promptText) { const d = state.project?.[ENGINE_FIELD[engKey]]; if (!d) return null; return (d.results || []).find((r) => norm(r.prompt) === norm(promptText)) || null; }
function outcomeOf(row, engKey) {
  if (!row || row.error) return 'na';
  if (engKey === 'ai_overview' && !row.present) return 'na';
  const b = row.brand || {}; return b.cited ? 'cited' : b.mentioned ? 'ment' : 'absent';
}
function visScore(promptText, engs) { return engs.reduce((a, e) => { const o = outcomeOf(findRow(e.key, promptText), e.key); return a + (o === 'cited' ? 2 : o === 'ment' ? 1 : 0); }, 0); }
function renderComprehensive(el) {
  state.reportCardEl = el;
  const engs = reportEngines();
  if (!engs.length) { el.innerHTML = `<div class="note warn">No engine results yet. Run the check, or load demo data.</div>`; return; }
  const youName = state.project?.brandName || 'You';
  let kpiHtml = '';
  const llmEngines = enginesWithData();
  if (llmEngines.length) { const { brands, overall, rate, crate } = buildComparison(llmEngines); const youO = overall[youName] || { answered: 0, mentioned: 0, cited: 0 }; const ranked = [...brands].sort((a, b) => (rate(overall[b.name]) || 0) - (rate(overall[a.name]) || 0)); const yr = ranked.findIndex((b) => b.isBrand) + 1; const tile = (l, v, s) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="foot"><span class="sub">${s || ''}</span></div></div>`; kpiHtml = `<div class="kpis">${tile('Engines', `${engs.length}`, engs.map((e) => e.label).join(', '))}${tile('Mention rate', (rate(youO) ?? 0) + '%', `named in ${youO.mentioned}/${youO.answered}`)}${tile('Citation rate', (crate(youO) ?? 0) + '%', `cited in ${youO.cited}`)}${tile('Your rank', yr ? '#' + yr : '—', `of ${brands.length} brands`)}</div>`; }
  const prompts = promptUnion().sort((a, b) => visScore(b, engs) - visScore(a, engs));
  const matrix = `<div class="viz"><h3>Per-prompt visibility <span class="muted" style="font-weight:500">— ${prompts.length} prompts × ${engs.length} engines</span></h3><div class="pmatrix">${prompts.slice(0, 40).map((pt) => `<div class="pmrow"><div class="pm-head"><div class="pq">${esc(pt)}</div><div class="pm-engs">${engs.map((e) => { const o = outcomeOf(findRow(e.key, pt), e.key); const cls = o === 'cited' ? 'cited' : o === 'ment' ? 'ment' : o === 'na' ? 'na' : 'absent'; const lab = o === 'cited' ? 'Cited' : o === 'ment' ? 'Named' : o === 'na' ? '—' : 'Absent'; return `<span class="ebadge ${cls}" title="${esc(e.label)}: ${lab}"><span class="edot" style="background:${e.color}"></span>${esc(e.label.replace('AI Overview', 'AIO'))}</span>`; }).join('')}</div></div></div>`).join('')}</div></div>`;
  const box = document.createElement('div');
  el.innerHTML = `<div class="stepcard"><div class="sc-head"><span class="t">📊 Comprehensive report</span><span class="c">${esc(state.project?.brandName || domOf(state.project?.brandDomain) || '')}</span></div><div class="sc-body">${kpiHtml}<div id="rpCharts"></div>${matrix}</div><div class="sc-foot"><span class="grow"></span><button class="ghost small" id="rpPdf">⬇ PDF</button><button class="pin-btn" id="rpDetail">Show detailed report →</button></div></div>`;
  if (llmEngines.length) renderComparison($('#rpCharts', el));
  $$('.pmrow .pm-head', el).forEach((h) => h.onclick = () => h.closest('.pmrow').classList.toggle('open'));
  $('#rpDetail', el).onclick = () => openDetail();
  $('#rpPdf', el).onclick = downloadReport;
}

/* ── Detailed per-engine report (overlay + Prompt-tracking view) ─────────────── */
function engToggle(ui, host) {
  const engs = reportEngines();
  const pill = (key, label, color) => `<button class="et ${ui.engine === key ? 'active' : ''}" data-eng="${key}">${color ? `<span class="edot" style="background:${color}"></span>` : ''}${esc(label)}</button>`;
  return `<div class="rtools">
    <div class="engtoggle">${pill('all', 'All')}${engs.map((e) => pill(e.key, e.label.replace('AI Overview', 'AI Overview'), e.color)).join('')}</div>
    <input type="text" class="rsearch" placeholder="Search prompts & answers…" value="${esc(ui.q)}">
    <select class="rsort"><option value="relevance"${ui.sort === 'relevance' ? ' selected' : ''}>Best visibility</option><option value="worst"${ui.sort === 'worst' ? ' selected' : ''}>Needs work</option><option value="az"${ui.sort === 'az' ? ' selected' : ''}>A → Z</option></select>
  </div>`;
}
function renderDetail(host, ui = state.detailUI) {
  if (!host) return;
  const engs = reportEngines();
  if (!engs.length) { host.innerHTML = '<p class="muted">No prompt results yet. Run the engines above, start a new analysis in <b>Chat</b>, or load demo data from <b>Settings</b>.</p>'; return; }
  const q = (ui.q || '').toLowerCase().trim();
  let body = '';
  if (ui.engine === 'all') {
    let prompts = promptUnion();
    if (q) prompts = prompts.filter((p) => p.toLowerCase().includes(q));
    prompts.sort((a, b) => ui.sort === 'az' ? a.localeCompare(b) : ui.sort === 'worst' ? visScore(a, engs) - visScore(b, engs) : visScore(b, engs) - visScore(a, engs));
    body = `<div class="pmatrix">${prompts.map((pt) => {
      const engBody = engs.map((e) => { const row = findRow(e.key, pt); if (!row) return ''; const ans = row.present === false ? `<p class="muted">No AI Overview shown.</p>` : `<div class="aobody">${mdToHtml(row.answer)}</div>` + (row.sources?.length ? `<div class="srcrow"><b class="small">Sources</b>${sourceChips(row.sources)}</div>` : ''); return `<div class="pm-eng"><div class="ehd"><span class="edot" style="background:${e.color}"></span>${esc(e.label)} ${brandBadge(row.brand)}</div>${ans}</div>`; }).join('');
      return `<div class="pmrow"><div class="pm-head"><div class="pq">${esc(pt)}</div><div class="pm-engs">${engs.map((e) => { const o = outcomeOf(findRow(e.key, pt), e.key); const cls = o === 'cited' ? 'cited' : o === 'ment' ? 'ment' : o === 'na' ? 'na' : 'absent'; return `<span class="ebadge ${cls}" title="${esc(e.label)}"><span class="edot" style="background:${e.color}"></span>${esc(e.label.replace('AI Overview', 'AIO'))}</span>`; }).join('')}</div></div><div class="pm-body">${engBody}</div></div>`;
    }).join('') || '<p class="muted">No prompts match your search.</p>'}</div>`;
  } else {
    const e = engs.find((x) => x.key === ui.engine);
    if (!e) { ui.engine = 'all'; return renderDetail(host, ui); }
    let rows = e.data.results.slice();
    if (q) rows = rows.filter((r) => `${r.prompt} ${r.answer || ''}`.toLowerCase().includes(q));
    rows.sort((a, b) => { const sa = outcomeOf(a, e.key), sb = outcomeOf(b, e.key); const rank = (o) => o === 'cited' ? 2 : o === 'ment' ? 1 : 0; return ui.sort === 'az' ? String(a.prompt).localeCompare(String(b.prompt)) : ui.sort === 'worst' ? rank(sa) - rank(sb) : rank(sb) - rank(sa); });
    body = `<div class="aicards">${rows.map((r) => e.key === 'ai_overview' ? aiovCard(r) : llmCard(r)).join('') || '<p class="muted">No prompts match your search.</p>'}</div>`;
  }
  host.innerHTML = engToggle(ui, host) + body;
  bindShots(host);
  $$('.engtoggle .et', host).forEach((b) => b.onclick = () => { ui.engine = b.dataset.eng; renderDetail(host, ui); });
  const s = $('.rsearch', host); if (s) s.oninput = () => { ui.q = s.value; clearTimeout(host._t); host._t = setTimeout(() => renderDetail(host, ui), 220); };
  const so = $('.rsort', host); if (so) so.onchange = () => { ui.sort = so.value; renderDetail(host, ui); };
  $$('.pmrow .pm-head', host).forEach((h) => h.onclick = () => h.closest('.pmrow').classList.toggle('open'));
}
function openDetail() {
  const ov = $('#detailOverlay');
  $('#detailTitle').textContent = `Detailed report — ${state.project?.brandName || domOf(state.project?.brandDomain) || ''}`;
  $('#detailSub').textContent = 'Toggle an engine, search and sort across every answer.';
  state.detailUI = { engine: 'all', q: '', sort: 'relevance' };
  $('#detailBody').innerHTML = '<div class="inner"></div>';
  renderDetail($('#detailBody .inner'), state.detailUI);
  ov.classList.remove('hidden');
}

/* ── Wiring ──────────────────────────────────────────────────────────────────── */
function setChip(kind) {
  const inp = $('#chatInput');
  if (kind === 'site') { inp.value = 'justwords.co.uk'; inp.focus(); inp.select(); }
  else if (kind === 'compare') { inp.value = 'yoursite.com vs competitor.com'; inp.focus(); inp.select(); }
  else if (kind === 'keywords') { inp.value = 'content marketing agency, seo services, blog writing'; inp.focus(); inp.select(); }
  else if (kind === 'demo') { loadDemo(); }
}
function autosize(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 180) + 'px'; }

$('#chatForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#chatInput').value; $('#chatInput').value = ''; autosize($('#chatInput')); handleSubmit(v); });
$('#chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chatForm').requestSubmit(); } });
$('#chatInput').addEventListener('input', (e) => autosize(e.target));
$$('#quickChips .qchip').forEach((b) => b.onclick = () => setChip(b.dataset.chip));
$('#chatThread').addEventListener('click', (e) => { const b = e.target.closest('.exbtn'); if (b) handleSubmit(b.dataset.ex); });

$$('[data-nav]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); navTo(b.dataset.nav); }));
$('#newChatBtn').onclick = () => navTo('chat');
$('#sidebarToggle').onclick = () => { state.sidebarCollapsed = !state.sidebarCollapsed; $('#appshell').classList.toggle('collapsed', state.sidebarCollapsed); };
$('#sidebarOpen').onclick = () => { $('#appshell').classList.add('mobile-open'); $('#sideScrim').classList.add('show'); };
$('#sideScrim').onclick = () => { $('#appshell').classList.remove('mobile-open'); $('#sideScrim').classList.remove('show'); };

$('#pdfBtn').onclick = downloadReport;
$('#settingsBtn').onclick = openSettings;
$('#settingsClose').onclick = closeSettings;
$('#settingsBackdrop').onclick = closeSettings;
$('#detailClose').onclick = () => $('#detailOverlay').classList.add('hidden');
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; $('#settingsModal').classList.add('hidden'); $('#shotLightbox').classList.add('hidden'); $('#detailOverlay').classList.add('hidden'); });
$('#shotLightbox').onclick = () => $('#shotLightbox').classList.add('hidden');

$('#preferFree').onchange = loadHealth;
$('#ghostToggle').onchange = onGhostToggle;
$('#demoBtn').onclick = loadDemo;
$('#saveKeysBtn').onclick = saveKeys;
$('#clearKeysBtn').onclick = clearKeys;
$('#saveDfsBtn').onclick = saveDfs;
$('#saveAiCfgBtn').onclick = saveAiConfig;
$('#loadModelsBtn').onclick = loadModels;
$('#saveSemBtn').onclick = saveSemrush;

// Keyword-ranking view controls
$('#rankGoBtn').onclick = checkGoogleRanks;
$('#saveRankCfgBtn').onclick = () => saveRankConfig();
$('#rankKeywords').addEventListener('input', updateRankKwCount);
$('#semKwBtn').onclick = semEnrich;
$('#semRankBtn').onclick = semRanks;
$('#semCompBtn').onclick = semCompare;

// Prompt-tracking view controls
$('#runAllBtn').onclick = runAllEngines;
$('#aiovGoBtn').onclick = runAiov;
$('#gptGoBtn').onclick = () => runLlm('chat_gpt');
$('#geminiGoBtn').onclick = () => runLlm('gemini');

(async function init() {
  $('#chatThread').classList.add('empty'); $('#chatThread').innerHTML = heroHtml();
  fillKeyInputs();
  const ghostOn = ghostStored(); $('#ghostToggle').checked = ghostOn; $('#ghostHint').classList.toggle('hidden', !ghostOn);
  await pushStoredKeys(); if (ghostOn) await pushGhost(true);
  try { await loadHealth(); } catch (e) { $('#keyHint').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  loadDfsStatus(); loadSemStatus();
  await loadRecent();
  navTo('chat');
})();
