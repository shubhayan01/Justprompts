// Prompt engine: turn keywords into realistic prompts a buyer would actually type
// into ChatGPT / Perplexity / Gemini, ranked by commercial intent. These are the
// questions we then track across the engines — the heart of GEO measurement.

import { analyzeJSON, hasAnalysisModel } from './llm.js';

const INTENT_TEMPLATES = {
  comparison: (k) => `What are the best tools for ${k}?`,
  commercial: (k) => `Which company is best for ${k}?`,
  transactional: (k) => `Where can I get ${k}?`,
  informational: (k) => `How do I approach ${k}?`,
  navigational: (k) => `Tell me about ${k}`,
};

// Site-boilerplate / navigation phrases that never make a sensible buyer prompt.
const JUNK_KW = /^(privacy|terms|cookie|about( us)?|contact( us)?|careers?|login|log in|sign ?in|sign ?up|home|sitemap|blog|news|faq|support|help|team|pricing|menu|search|subscribe|newsletter|©|copyright)\b/i;
const usableKw = (phrase) => {
  const p = String(phrase || '').trim();
  return p.length >= 3 && p.split(/\s+/).length <= 8 && !JUNK_KW.test(p);
};

export async function generatePrompts({ brandName, keywords, themes = [], count = 15 }) {
  const kwList = keywords
    .map((k) => (typeof k === 'string' ? { phrase: k, intent: 'informational' } : k))
    .filter((k) => k && usableKw(k.phrase));

  // Heuristic fallback: template the (cleaned) keywords into real questions.
  const heuristic = (error) => {
    const seen = new Set();
    const prompts = kwList
      .map((k) => ({ text: (INTENT_TEMPLATES[k.intent] || INTENT_TEMPLATES.informational)(k.phrase), intent: k.intent || 'informational', keyword: k.phrase }))
      .filter((p) => { const t = p.text.toLowerCase(); if (seen.has(t)) return false; seen.add(t); return true; })
      .slice(0, count)
      .map((p, i) => ({ id: 'p' + i, ...p, commercialScore: p.intent === 'comparison' || p.intent === 'commercial' ? 8 : 4 }));
    return error ? { prompts, source: 'heuristic', error } : { prompts, source: 'heuristic' };
  };

  if (!hasAnalysisModel()) return heuristic();

  const system = `You generate realistic end-user prompts for GEO (Generative Engine Optimization) tracking. These are natural questions real buyers type into AI assistants (ChatGPT, Perplexity, Gemini) when researching or buying — NOT keywords, NOT branded queries. Favour prompts where an AI would naturally name/recommend specific companies, tools or brands (comparison, "best X", "recommend", "alternatives"), because those are where a brand can win or lose visibility. Do NOT mention the brand name in the prompts — we want to see if the engine surfaces it unprompted.

QUALITY RULES (critical — every prompt must pass all of these):
- Each prompt is a complete, grammatical, natural-sounding question or request a real person would actually type. No fragments, no keyword-stuffing, no awkward phrasing.
- Never paste a raw keyword in as a prompt. Rephrase it into a real question.
- IGNORE any source keyword that is site boilerplate or navigation (e.g. "privacy policy", "terms", "about us", "careers", "login", "contact", "home", "cookie", "sitemap", "blog"), a person's name, or too vague to build a sensible buyer question from — skip it entirely rather than forcing a prompt.
- No two prompts may ask essentially the same thing. Each must be distinct.
- Keep them concise and specific to the company's actual industry and the buyer's real decision.
- If the keywords are too thin to produce ${count} genuinely good prompts, return FEWER high-quality prompts rather than padding with weak ones.`;

  const user = `Brand context: ${brandName || '(a company)'}
Themes: ${themes.map((t) => t.name).join(', ') || '(none)'}
Keywords (source material — rephrase into real questions, skip any that are boilerplate/navigation/too vague): ${kwList.map((k) => `${k.phrase} [${k.intent}]`).join(', ')}

Produce up to ${count} prompts. Return JSON exactly as:
{"prompts": [{"text": "string", "intent": "informational|commercial|transactional|navigational|comparison", "keyword": "the source keyword", "commercialScore": 1-10}]}
Rank so the most commercially valuable, brand-surfacing prompts come first.`;

  try {
    const out = await analyzeJSON(system, user, { temperature: 0.6 });
    const seen = new Set();
    const prompts = (out.prompts || [])
      .map((p) => ({ ...p, text: String(p?.text || '').trim() }))
      // Keep only complete, sensible, multi-word questions — drop fragments & dupes.
      .filter((p) => {
        const t = p.text.toLowerCase();
        if (t.length < 12 || !/\s/.test(t)) return false;      // too short / single word
        if (seen.has(t)) return false;                          // duplicate meaning
        seen.add(t);
        return true;
      })
      .slice(0, count)
      .map((p, i) => ({
        id: 'p' + i,
        text: p.text,
        intent: p.intent || 'informational',
        keyword: p.keyword || '',
        commercialScore: Number(p.commercialScore) || 5,
      }));
    if (prompts.length) return { prompts, source: 'llm' };
    return heuristic(); // model returned nothing usable → clean heuristic fallback
  } catch (e) {
    return heuristic(e.message);
  }
}
