// ─────────────────────────────────────────────────────────────────────────────
//  AI search visibility via the DataForSEO APIs.
//
//  Three surfaces, all keyed off the same DataForSEO login+password:
//
//   1. Google AI Overview  — /v3/serp/google/organic/live/advanced with
//      load_async_ai_overview:true. We read the `ai_overview` element (its answer
//      markdown + the `references` it was built from) AND the organic results, so
//      for each prompt we can show: the AI Overview answer, every source it cites
//      (with the real publisher domain + its position), where the brand sits among
//      those sources, and where the brand ranks organically on the same SERP.
//
//   2. A real SERP screenshot — the Live Advanced endpoint has no screenshot, so
//      we use the task flow: task_post → wait for tasks_ready → /v3/serp/screenshot
//      (returns a hosted image URL that lives ~1 day). Best-effort: if it isn't
//      ready in time we just return the rendered card without a picture.
//
//   3. ChatGPT & Gemini answers — /v3/ai_optimization/{chat_gpt|gemini}/
//      llm_responses/live with web_search:true, so the models browse live and
//      return real citations. We read the answer text + the annotation sources.
//
//  Auth is HTTP Basic (login:password) — the same credentials the rank tracker
//  uses. Everything here is cost-aware and fails soft (an error on one prompt
//  never kills the run).
// ─────────────────────────────────────────────────────────────────────────────

import { getDfs, dfsConfigured } from './config.js';
import { domainOf } from './crawl.js';

const BASE = 'https://api.dataforseo.com';
const TIMEOUT_MS = 120_000;
const CONCURRENCY = Number(process.env.DATAFORSEO_CONCURRENCY) || 5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function authHeader() {
  const { login, password } = getDfs();
  return 'Basic ' + Buffer.from(`${login}:${password}`).toString('base64');
}

async function dfsPost(path, body, { timeout = TIMEOUT_MS, retries = 2 } = {}) {
  const url = BASE + path;
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader() },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const txt = await res.text();
      let json; try { json = txt ? JSON.parse(txt) : {}; } catch { json = { _raw: txt }; }
      if (!res.ok || (json.status_code && json.status_code >= 40000)) {
        if ((res.status === 429 || res.status === 502 || res.status === 503) && attempt < retries) {
          clearTimeout(timer); await sleep(Math.min(1500 * 2 ** attempt, 8000)); continue;
        }
        if (res.status === 401 || json.status_code === 40100) {
          throw new Error('DataForSEO rejected the login/password (401). Check your credentials in ⚙️ Settings.');
        }
        const msg = json.status_message || json._raw || res.statusText;
        throw new Error(`DataForSEO: ${String(msg).slice(0, 200)}`);
      }
      return json;
    } catch (e) {
      if (e.name === 'AbortError') {
        if (attempt < retries) { clearTimeout(timer); await sleep(1000); continue; }
        throw new Error(`DataForSEO timed out after ${timeout / 1000}s`);
      }
      throw e;
    } finally { clearTimeout(timer); }
  }
}

async function dfsGet(path, { timeout = 30_000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(BASE + path, { headers: { Authorization: authHeader() }, signal: ctrl.signal });
    const json = await res.json();
    if (json.status_code === 40100 || res.status === 401) throw new Error('Invalid DataForSEO login or password.');
    return json;
  } finally { clearTimeout(timer); }
}

// ── Shared helpers ─────────────────────────────────────────────────────────────
function hostOf(s) {
  if (!s) return '';
  try { return new URL(/^https?:/i.test(s) ? s : 'https://' + s).hostname.replace(/^www\./, '').toLowerCase(); }
  catch { return ''; }
}
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Strip zero-width/joiner characters and fold accents, so "Café" matches "Cafe"
// and invisible characters a model slips into its answer never block a match.
function normText(s) {
  return String(s || '')
    .replace(/[​-‏⁠﻿­]/g, '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

// The core label of a domain (acmecrm.com → "acmecrm"), used as an implicit
// brand/competitor alias so a bare domain or run-together name still matches.
function domainLabel(domain) {
  const d = hostOf(domain) || String(domain || '');
  const first = d.split('.')[0] || '';
  return /^[a-z0-9]{2,}$/i.test(first) ? first : '';
}

// A matcher for one brand/competitor name that is forgiving about how a model
// writes it: tokens may be separated by spaces, hyphens, underscores or nothing
// ("Acme CRM" ~ "acme-crm" ~ "AcmeCRM"), case folded, with unicode-aware word
// boundaries (so "Acme CRM's" and "(Acme CRM)" still match, "Acmerican" does not).
function nameRegex(name) {
  const tokens = normText(name).trim().split(/[\s\-_]+/).filter(Boolean).map(esc);
  if (!tokens.length) return null;
  try {
    return new RegExp(`(?<![\\p{L}\\p{N}])${tokens.join('[\\s\\-_]*')}(?![\\p{L}\\p{N}])`, 'iu');
  } catch {
    // Older engines without lookbehind/\p{} — fall back to a plain word boundary.
    return new RegExp(`\\b${tokens.join('[\\s\\-_]*')}\\b`, 'i');
  }
}

// Build a de-duplicated set of matchers from a list of names (+ optional domains).
function buildNameMatchers(names, domains = []) {
  const seen = new Set();
  const regs = [];
  const add = (n) => {
    if (!n) return;
    const key = normText(n).toLowerCase().replace(/[\s\-_]+/g, '');
    if (key.length < 2 || seen.has(key)) return;
    seen.add(key);
    const r = nameRegex(n);
    if (r) regs.push(r);
  };
  (names || []).forEach(add);
  (domains || []).forEach((d) => add(domainLabel(d)));
  return regs;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

// Google wraps AI-Overview source links as redirects. Two shapes:
//   /url?q=<real url>   (plain — decodable here)
//   /goto?url=<opaque encrypted token>  (AIO — only Google's redirector resolves it)
// We decode the plain shape; the opaque one is resolved by following the hop
// (see resolveGoogleRedirect). Returns the best URL we can get synchronously.
function unwrapGoogleRedirect(url) {
  if (!url) return '';
  let u; try { u = new URL(url); } catch { return url; }
  if (!/(^|\.)google\.com$/i.test(u.hostname)) return url;
  const q = u.searchParams.get('q') || u.searchParams.get('url') || '';
  if (/^https?:\/\//i.test(q)) return q;
  return url; // opaque token — leave for resolveGoogleRedirect to follow
}

const isGoogleHost = (url) => /(^|\.)google\.com$/i.test(hostOf(url));

// Follow a Google /goto redirect to the real publisher by reading Location
// headers (no body download, no DataForSEO cost). Stops at the first non-Google
// host. Best-effort: on any error/timeout we return the original URL.
async function resolveGoogleRedirect(url) {
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    let r;
    try {
      r = await fetch(cur, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
    } catch { return cur; }
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (!loc) return cur;
      try { cur = new URL(loc, cur).href; } catch { return cur; }
      if (!isGoogleHost(cur)) return cur; // reached the real site
    } else return cur;
  }
  return cur;
}

// Resolve every still-Google source link in a reference list (parallel, capped).
async function resolveSources(sources) {
  await Promise.all(sources.map(async (s) => {
    if (!s.url || (s.domain && !isGoogleHost(s.url) && s.domain !== 'google.com')) return;
    if (!isGoogleHost(s.url)) return;
    const real = await resolveGoogleRedirect(s.url);
    if (real && real !== s.url && !isGoogleHost(real)) {
      s.url = real;
      const d = hostOf(real);
      if (d) { s.domain = d; if (!s.label || s.label === 'source' || s.label === 'google.com') s.label = d; }
    }
  }));
  // De-dupe again now that opaque tokens have resolved to real domains.
  const seen = new Set();
  return sources.filter((s) => { const k = s.domain + '|' + s.url; if (seen.has(k)) return false; seen.add(k); return true; });
}

// DataForSEO's AI-Overview markdown carries [Highlight start]…[Highlight end]
// markers and inline [[n]](google-redirect) citations. We bold the highlights
// and drop the inline citations (sources are shown separately as chips).
function cleanAoMarkdown(md) {
  let s = md || '';
  s = s.replace(/[​-‏⁠﻿]/g, '');            // zero-width / word-joiner chars
  s = s.replace(/`+/g, '');                                     // stray backticks DFS wraps highlights in
  s = s.replace(/\[Highlight start\]\s*/gi, '**').replace(/\s*\[Highlight end\]/gi, '**');
  s = s.replace(/\[([^\]]+)\]\((?:https?:)?\/\/[^)]*\)/g, '$1'); // [text](url) → text (sources shown as chips)
  s = s.replace(/\((?:https?:)?\/\/[^)]*\)/g, '');               // bare (url) citation groups
  s = s.replace(/\[\[?\d+\]\]?/g, '');                           // bare [[1]]
  s = s.replace(/\s*\+\d+(?=\s|$)/g, '');                        // trailing "+2" citation tags Google appends
  s = s.replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,;:!?])/g, '$1'); // tidy spaces left by removals
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function domainMatches(resultDomain, target) {
  if (!resultDomain || !target) return false;
  return resultDomain === target || resultDomain.endsWith('.' + target) || target.endsWith('.' + resultDomain);
}

// Does any brand name / alias / domain label appear in the text? Forgiving about
// separators, case and accents (see nameRegex). `domains` add the domain core as
// an implicit alias ("acmecrm.com" also matches a bare "AcmeCRM" in prose).
function textMentions(text, names, domains = []) {
  const hay = normText(text);
  return buildNameMatchers(names, domains).some((r) => r.test(hay));
}

// Tag each source with whether it's the brand or a competitor.
function tagSources(sources, brandDomain, competitors) {
  return sources.map((s) => {
    const dom = s.domain || hostOf(s.url);
    const isBrand = domainMatches(dom, brandDomain);
    const comp = competitors.find((c) => c.domain && domainMatches(dom, c.domain));
    return { ...s, domain: dom, isBrand, isCompetitor: !!comp, competitorName: comp?.name || '' };
  });
}

// ── 1. Google AI Overview (+ organic rank) ──────────────────────────────────────
const AO_REFERENCE = 'ai_overview_reference';

// Walk every nested element of an ai_overview item and collect its references.
function collectAoReferences(aiOverview) {
  const refs = [];
  const seen = new Set();
  const push = (r) => {
    if (!r || r.type !== AO_REFERENCE) return;
    const url = unwrapGoogleRedirect(r.url || '');
    // Prefer DataForSEO's parsed domain; fall back to the unwrapped URL. Never
    // let a google.com redirect masquerade as the real publisher.
    let domain = (r.domain && r.domain !== 'google.com') ? r.domain.replace(/^www\./, '').toLowerCase() : hostOf(url);
    if (domain === 'google.com') domain = hostOf(r.source) || '';
    const label = r.source || r.title || domain || 'source';
    const key = domain + '|' + url + '|' + label;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ title: r.title || '', source: r.source || '', label, domain, url, text: r.text || '' });
  };
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    (node.references || []).forEach(push);
    (node.items || []).forEach(walk);
    (node.components || []).forEach(walk);
  };
  walk(aiOverview);
  return refs;
}

// Pull a readable answer out of the ai_overview element.
function aoAnswerText(aiOverview) {
  if (aiOverview.markdown) return cleanAoMarkdown(aiOverview.markdown);
  const parts = [];
  for (const el of (aiOverview.items || [])) {
    if (el.markdown) parts.push(el.markdown);
    else if (el.text) parts.push((el.title ? `**${el.title}**\n` : '') + el.text);
  }
  return cleanAoMarkdown(parts.join('\n\n'));
}

function analyzeOrganic(items, brandDomain, competitors) {
  const organic = items.filter((it) => it.type === 'organic');
  let brand = null;
  const compHits = [];
  for (const it of organic) {
    const dom = itemDomain(it);
    if (!dom) continue;
    if (!brand && domainMatches(dom, brandDomain)) brand = { position: it.rank_group, url: it.url, title: it.title || '' };
    for (const c of competitors) {
      if (c.domain && domainMatches(dom, c.domain) && !compHits.some((x) => x.name === c.name)) {
        compHits.push({ name: c.name, position: it.rank_group });
      }
    }
  }
  return { brand, topCompetitor: compHits.sort((a, b) => a.position - b.position)[0] || null };
}

// Real publisher domain of an organic item (Google obfuscates .url as a redirect).
function itemDomain(item) {
  const bc = (item.breadcrumb || '').trim();
  if (bc) { const h = hostOf(bc.split(/[\s›>|]/).filter(Boolean)[0] || ''); if (h && h !== 'google.com') return h; }
  const h = hostOf(item.url || '');
  return h && h !== 'google.com' ? h : '';
}

// DataForSEO SERP scrapes sometimes fail transiently at the TASK level
// ("Internal SE Server Error.") while the HTTP request itself is 200 OK. These
// succeed on retry, so detect them and try again rather than surfacing the error.
function taskTransient(t) {
  const sc = Number(t?.status_code) || 0;
  const msg = (t?.status_message || '').toLowerCase();
  return sc >= 40000 && (sc === 40400 || sc === 40500 || sc >= 50000
    || msg.includes('internal') || msg.includes('server error') || msg.includes('try again') || msg.includes('timeout'));
}

// Fetch + analyse ONE prompt's Google SERP for its AI Overview (retries transient SE errors).
async function aiOverviewOne(prompt, opts) {
  const { brandDomain, brandNames, competitors, locationName, languageCode, device } = opts;
  const task = {
    keyword: prompt.text, location_name: locationName, language_code: languageCode,
    device: device || 'desktop', depth: 20, load_async_ai_overview: true,
  };
  let t = {}, r, cost = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    let json;
    try {
      json = await dfsPost('/v3/serp/google/organic/live/advanced', [task]);
    } catch (e) {
      if (attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
      return { present: false, error: e.message, sources: [], cost };
    }
    t = (json.tasks || [])[0] || {};
    r = (t.result || [])[0];
    cost += json.cost || t.cost || 0;
    if (r && Array.isArray(r.items)) break;         // got a usable SERP
    if (taskTransient(t) && attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
    break;
  }
  const items = (r && Array.isArray(r.items)) ? r.items : [];
  const ao = items.find((it) => it.type === 'ai_overview');
  const { brand: orgBrand, topCompetitor } = analyzeOrganic(items, brandDomain, competitors);

  if (!ao) {
    return { present: false, sources: [], organic: orgBrand, topCompetitor, cost, taskId: t.id || null,
      error: (!r && t.status_message) ? t.status_message : undefined };
  }

  const answer = aoAnswerText(ao);
  let refs = await resolveSources(collectAoReferences(ao));
  let sources = tagSources(refs, brandDomain, competitors).map((s, i) => ({ rank: i + 1, ...s }));
  const citedIdx = sources.findIndex((s) => s.isBrand);
  const mentioned = textMentions(answer, brandNames, [brandDomain]) || citedIdx >= 0;

  return {
    present: true,
    answer,
    sources,
    brand: { mentioned, cited: citedIdx >= 0, sourceRank: citedIdx >= 0 ? citedIdx + 1 : null },
    organic: orgBrand,
    topCompetitor,
    taskId: t.id || null,
    cost,
  };
}

// ── 2. Real SERP screenshot (task flow, best-effort) ─────────────────────────────
async function screenshotPost(prompt, opts) {
  const task = {
    keyword: prompt.text, location_name: opts.locationName, language_code: opts.languageCode,
    device: opts.device || 'desktop', depth: 20, load_async_ai_overview: true, priority: 2,
  };
  const json = await dfsPost('/v3/serp/google/organic/task_post', [task]);
  return (json.tasks || [])[0]?.id || null;
}

async function tasksReady() {
  try {
    const json = await dfsGet('/v3/serp/google/organic/tasks_ready');
    const ids = new Set();
    for (const t of (json.tasks || [])) for (const r of (t.result || [])) if (r.id) ids.add(r.id);
    return ids;
  } catch { return new Set(); }
}

async function screenshotGet(taskId, device) {
  const preset = device === 'mobile' ? 'mobile' : 'desktop';
  const json = await dfsPost('/v3/serp/screenshot', [{ task_id: taskId, browser_preset: preset }]);
  const item = (json.tasks || [])[0]?.result?.[0]?.items?.[0];
  return { url: item?.image || null, cost: json.cost || 0 };
}

// Capture screenshots for a set of {promptId, taskId}. Polls tasks_ready up to
// `maxWaitMs`, then fetches each ready task's screenshot. Calls onShot(promptId,url).
async function captureScreenshots(jobs, { device, maxWaitMs = 90_000, onShot }) {
  const pending = new Map(jobs.filter((j) => j.taskId).map((j) => [j.taskId, j.promptId]));
  if (!pending.size) return 0;
  let spent = 0;
  const deadline = Date.now() + maxWaitMs;
  while (pending.size && Date.now() < deadline) {
    await sleep(5000);
    const ready = await tasksReady();
    for (const taskId of [...pending.keys()]) {
      if (!ready.has(taskId)) continue;
      const promptId = pending.get(taskId);
      pending.delete(taskId);
      try {
        const { url, cost } = await screenshotGet(taskId, device);
        spent += cost;
        if (url && onShot) onShot(promptId, url);
      } catch { /* best-effort */ }
    }
  }
  return spent;
}

// ── 3. ChatGPT & Gemini answers (AI Optimization LLM Responses) ──────────────────
const LLM_PATH = {
  chat_gpt: '/v3/ai_optimization/chat_gpt/llm_responses/live',
  gemini: '/v3/ai_optimization/gemini/llm_responses/live',
  claude: '/v3/ai_optimization/claude/llm_responses/live',
  perplexity: '/v3/ai_optimization/perplexity/llm_responses/live',
};
export const DEFAULT_LLM_MODEL = {
  chat_gpt: 'gpt-4.1',
  gemini: 'gemini-2.5-flash',
  claude: 'claude-sonnet-4-5',
  perplexity: 'sonar',
};

// Flatten the model answer text out of items[].sections[].
function llmAnswerText(result) {
  const parts = [];
  for (const it of (result.items || [])) {
    if (it.type !== 'message') continue;
    for (const sec of (it.sections || [])) if (sec.type === 'text' && sec.text) parts.push(sec.text);
  }
  return parts.join('\n\n').trim();
}

// Collect citation sources from annotations (+ ChatGPT's search_results).
function llmSources(result) {
  const out = [];
  const seen = new Set();
  const add = (url0, title) => {
    const url = unwrapGoogleRedirect(url0);
    const dom = hostOf(url);
    const key = dom + '|' + url;
    if (!url || seen.has(key)) return;
    seen.add(key);
    out.push({ title: title || dom, label: title || dom, url, domain: dom });
  };
  for (const it of (result.items || [])) {
    for (const sec of (it.sections || [])) {
      for (const a of (sec.annotations || [])) add(a.direct_url || a.url, a.title);
    }
  }
  for (const sr of (result.search_results || [])) add(sr.url, sr.title);
  return out;
}

// Perplexity's sonar models web-search by default and reject a `web_search` field.
const acceptsWebSearch = (platform) => platform !== 'perplexity';

async function llmOne(platform, prompt, opts) {
  const { brandDomain, brandNames, competitors, model, webSearch } = opts;
  const task = {
    user_prompt: String(prompt.text).slice(0, 500),
    model_name: model || DEFAULT_LLM_MODEL[platform],
  };
  if (acceptsWebSearch(platform)) task.web_search = webSearch !== false;

  // Retry transient DataForSEO task errors (same pattern as AI Overview), and
  // fall back to no web_search once if the engine rejects that field.
  let t = {}, r, cost = 0, lastErr = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    let json;
    try {
      json = await dfsPost(LLM_PATH[platform], [task]);
    } catch (e) { lastErr = e.message; continue; }
    t = (json.tasks || [])[0] || {};
    cost += json.cost || t.cost || 0;
    r = (t.result || [])[0];
    if (r) break;
    lastErr = t.status_message || 'no result';
    // If the model/field was rejected while web_search was on, drop it and retry.
    if ('web_search' in task && /web.?search|invalid field|not supported|unknown|unrecognized/i.test(lastErr)) {
      delete task.web_search; continue;
    }
    if (!taskTransient(t)) break;
  }
  if (!r) return { answer: '', sources: [], error: lastErr || 'no result', cost };

  const answer = llmAnswerText(r);
  const sources = tagSources(await resolveSources(llmSources(r)), brandDomain, competitors).map((s, i) => ({ rank: i + 1, ...s }));
  const citedIdx = sources.findIndex((s) => s.isBrand);
  const mentioned = textMentions(answer, brandNames, [brandDomain]) || citedIdx >= 0;

  // Per-entity (you + each competitor) mention/citation, for the comparison view.
  const entities = [{
    name: brandNames[0] || 'You', isBrand: true, mentioned,
    cited: citedIdx >= 0, sourceRank: citedIdx >= 0 ? citedIdx + 1 : null,
  }];
  for (const c of (competitors || [])) {
    if (!c.name) continue;
    const srcIdx = sources.findIndex((s) => s.isCompetitor && s.competitorName === c.name);
    entities.push({
      name: c.name, isBrand: false,
      mentioned: textMentions(answer, [c.name], [c.domain]) || srcIdx >= 0,
      cited: srcIdx >= 0, sourceRank: srcIdx >= 0 ? srcIdx + 1 : null,
    });
  }

  return {
    answer,
    sources,
    brand: { mentioned, cited: citedIdx >= 0, sourceRank: citedIdx >= 0 ? citedIdx + 1 : null },
    entities,
    model: r.model_name || task.model_name,
    webSearch: !!r.web_search,
    cost,
  };
}

// ── Concurrency pool ─────────────────────────────────────────────────────────────
async function pool(items, concurrency, worker, onDone) {
  let next = 0, done = 0;
  const results = new Array(items.length);
  async function run() {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
      done++;
      if (onDone) onDone(results[i], done, i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}

function projectBits(project) {
  const brandDomain = domainOf(project.brandDomain);
  const brandNames = [project.brandName, ...(project.brandAliases || [])].filter(Boolean);
  const competitors = (project.competitors || []).map((c) => ({ name: c.name, domain: domainOf(c.domain) })).filter((c) => c.name || c.domain);
  return { brandDomain, brandNames, competitors };
}

// ── Public: run AI Overview over a project's prompts (SSE-driven) ───────────────
export async function trackAiOverview({ project, prompts, config, onProgress, onScreenshot, onPhase }) {
  if (!dfsConfigured()) throw new Error('Add your DataForSEO login & password in ⚙️ Settings first.');
  const { brandDomain, brandNames, competitors } = projectBits(project);
  const locationName = config.location || 'United Kingdom';
  const languageCode = config.language || 'en';
  const device = config.device || 'desktop';
  const opts = { brandDomain, brandNames, competitors, locationName, languageCode, device };

  let totalCost = 0;
  const results = await pool(prompts, CONCURRENCY,
    async (p) => { const res = await aiOverviewOne(p, opts); totalCost += res.cost || 0; return { promptId: p.id, prompt: p.text, ...res }; },
    (r, done) => onProgress && onProgress(done, prompts.length, r),
  );

  // Best-effort screenshots for the prompts that produced an AI Overview.
  if (config.screenshots !== false) {
    try {
      const shotPrompts = prompts.filter((p) => results.find((r) => r.promptId === p.id && r.present));
      if (shotPrompts.length && onPhase) onPhase(`capturing ${shotPrompts.length} Google screenshot(s)…`);
      const jobs = [];
      for (const p of shotPrompts) {
        try { jobs.push({ promptId: p.id, taskId: await screenshotPost(p, opts) }); } catch { /* skip */ }
      }
      const spent = await captureScreenshots(jobs, {
        device,
        onShot: (promptId, url) => {
          const row = results.find((r) => r.promptId === promptId);
          if (row) row.screenshotUrl = url;
          if (onScreenshot) onScreenshot(promptId, url);
        },
      });
      totalCost += spent;
    } catch { /* screenshots are optional */ }
  }

  return {
    ts: new Date().toISOString(), location: locationName, language: languageCode, device,
    cost: Math.round(totalCost * 10000) / 10000,
    results, summary: summarizeAiOverview(results),
  };
}

// ── Model discovery / self-heal ────────────────────────────────────────────────
// DataForSEO rejects a model the account can't use. We fetch the live model list
// per platform (cached) and auto-pick a valid one when the configured name isn't
// available — so Gemini/Claude work without the user hand-editing model strings.
const MODEL_CACHE = {};
const MODEL_PREF = {
  chat_gpt: ['gpt-4.1', 'gpt-4o', 'gpt-5', 'gpt-5-mini', 'gpt-4.1-mini', 'gpt-4o-mini'],
  gemini: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-2.5-flash-lite'],
  claude: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-sonnet-5', 'claude-opus-4-5'],
  perplexity: ['sonar', 'sonar-pro', 'sonar-reasoning-pro'],
};
export async function availableModels(platform) {
  if (!LLM_PATH[platform]) return [];
  if (MODEL_CACHE[platform]) return MODEL_CACHE[platform];
  try {
    const json = await dfsGet(`/v3/ai_optimization/${platform}/llm_responses/models`);
    const t = (json.tasks || [])[0] || {};
    const list = [];
    for (const r of (t.result || [])) {
      if (typeof r === 'string') list.push(r);
      else if (r && r.model_name) list.push(r.model_name);
      else if (r && Array.isArray(r.items)) for (const it of r.items) { if (it?.model_name) list.push(it.model_name); }
    }
    if (list.length) MODEL_CACHE[platform] = list;
    return list;
  } catch { return []; }
}
// Cheaper tiers to prefer when the configured model isn't in the account's list.
const CHEAP_HINTS = ['flash', 'mini', 'lite', 'haiku', 'nano', 'small', 'fast', 'sonar'];
async function resolveModel(platform, requested) {
  const list = await availableModels(platform);
  if (!list.length) return requested;                 // can't verify — use as given
  if (requested && list.includes(requested)) return requested;
  for (const pref of (MODEL_PREF[platform] || [])) if (list.includes(pref)) return pref;
  const cheap = list.find((m) => CHEAP_HINTS.some((h) => m.toLowerCase().includes(h)));
  return cheap || list[0];                             // a valid model this account has
}

// ── Public: run one LLM (ChatGPT / Gemini / Claude / Perplexity) over the prompts ─
export async function trackLlm({ platform, project, prompts, config, onProgress }) {
  if (!dfsConfigured()) throw new Error('Add your DataForSEO login & password in ⚙️ Settings first.');
  if (!LLM_PATH[platform]) throw new Error('Unknown platform: ' + platform);
  const { brandDomain, brandNames, competitors } = projectBits(project);
  const model = await resolveModel(platform, config.model || DEFAULT_LLM_MODEL[platform]);
  const opts = { brandDomain, brandNames, competitors, model, webSearch: config.webSearch !== false };

  let totalCost = 0;
  const results = await pool(prompts, Math.min(CONCURRENCY, 5),
    async (p) => { const res = await llmOne(platform, p, opts); totalCost += res.cost || 0; return { promptId: p.id, prompt: p.text, ...res }; },
    (r, done) => onProgress && onProgress(done, prompts.length, r),
  );

  return {
    ts: new Date().toISOString(), platform, model,
    cost: Math.round(totalCost * 10000) / 10000,
    results, summary: summarizeLlm(results),
  };
}

// ── Summaries (shared shape so the dashboard tiles read the same everywhere) ────
function topDomains(results, { brandDomain } = {}) {
  const counts = new Map();
  for (const r of results) for (const s of (r.sources || [])) {
    if (!s.domain) continue;
    const e = counts.get(s.domain) || { domain: s.domain, count: 0, isBrand: s.isBrand, isCompetitor: s.isCompetitor, competitorName: s.competitorName };
    e.count++; counts.set(s.domain, e);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 12);
}

export function summarizeAiOverview(results) {
  const present = results.filter((r) => r.present);
  const mentioned = present.filter((r) => r.brand?.mentioned).length;
  const cited = present.filter((r) => r.brand?.cited).length;
  const ranks = present.map((r) => r.brand?.sourceRank).filter((x) => typeof x === 'number');
  const avgSourceRank = ranks.length ? Math.round((ranks.reduce((a, b) => a + b, 0) / ranks.length) * 10) / 10 : null;
  return {
    prompts: results.length,
    present: present.length,
    mentioned, cited,
    mentionRate: present.length ? Math.round((mentioned / present.length) * 100) : 0,
    citationRate: present.length ? Math.round((cited / present.length) * 100) : 0,
    avgSourceRank,
    topDomains: topDomains(results),
  };
}

export function summarizeLlm(results) {
  const ok = results.filter((r) => !r.error);
  const mentioned = ok.filter((r) => r.brand?.mentioned).length;
  const cited = ok.filter((r) => r.brand?.cited).length;
  const errs = results.filter((r) => r.error);
  return {
    prompts: results.length,
    answered: ok.length,
    errored: errs.length,
    firstError: errs[0]?.error || null,
    mentioned, cited,
    mentionRate: ok.length ? Math.round((mentioned / ok.length) * 100) : 0,
    citationRate: ok.length ? Math.round((cited / ok.length) * 100) : 0,
    topDomains: topDomains(results),
  };
}

// Default AI config for a project (location/language fall back to the rank config).
export function defaultAiConfig(project) {
  return {
    location: project.aiConfig?.location || project.rankConfig?.location || 'United Kingdom',
    language: project.aiConfig?.language || project.rankConfig?.language || 'en',
    device: project.aiConfig?.device || 'desktop',
    gptModel: project.aiConfig?.gptModel || DEFAULT_LLM_MODEL.chat_gpt,
    geminiModel: project.aiConfig?.geminiModel || DEFAULT_LLM_MODEL.gemini,
    claudeModel: project.aiConfig?.claudeModel || DEFAULT_LLM_MODEL.claude,
    perplexityModel: project.aiConfig?.perplexityModel || DEFAULT_LLM_MODEL.perplexity,
    webSearch: project.aiConfig?.webSearch !== false,
    screenshots: project.aiConfig?.screenshots !== false,
  };
}
