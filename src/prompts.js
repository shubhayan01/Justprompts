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

export async function generatePrompts({ brandName, keywords, themes = [], count = 15 }) {
  const kwList = keywords.map((k) => (typeof k === 'string' ? { phrase: k, intent: 'informational' } : k));

  if (!hasAnalysisModel()) {
    // Heuristic fallback: template the keywords.
    const prompts = kwList.slice(0, count).map((k, i) => ({
      id: 'p' + i,
      text: (INTENT_TEMPLATES[k.intent] || INTENT_TEMPLATES.informational)(k.phrase),
      intent: k.intent || 'informational',
      keyword: k.phrase,
      commercialScore: k.intent === 'comparison' || k.intent === 'commercial' ? 8 : 4,
    }));
    return { prompts, source: 'heuristic' };
  }

  const system = `You generate realistic end-user prompts for GEO (Generative Engine Optimization) tracking. These are natural, grammatical questions a real buyer would type into an AI assistant (ChatGPT, Perplexity, Gemini) when researching or choosing a provider — NOT keyword strings, NOT branded queries, NOT nonsense. Every prompt must read like a complete, sensible sentence a human would actually ask. Favour prompts where an AI would naturally name or recommend specific companies, tools or brands (e.g. "best X for Y", "top X companies", "recommend", "alternatives to", "which X should I use"), because those are where a brand wins or loses visibility. Rules: do NOT mention the brand's own name; do NOT produce duplicates or near-duplicates; do NOT output a prompt that is just a keyword with a word bolted on; skip any keyword that doesn't make a sensible question rather than forcing it. Keep each prompt under 120 characters.`;

  const user = `Brand context: ${brandName || '(a company)'}
Themes: ${themes.map((t) => t.name).join(', ') || '(none)'}
Keywords: ${kwList.map((k) => `${k.phrase} [${k.intent}]`).join(', ')}

Produce ${count} prompts. Return JSON exactly as:
{"prompts": [{"text": "string", "intent": "informational|commercial|transactional|navigational|comparison", "keyword": "the source keyword", "commercialScore": 1-10}]}
Rank so the most commercially valuable, brand-surfacing prompts come first.`;

  try {
    const out = await analyzeJSON(system, user, { temperature: 0.6 });
    const seen = new Set();
    const clean = (s) => String(s || '').trim().replace(/\s+/g, ' ');
    const prompts = (out.prompts || [])
      .map((p) => ({ ...p, text: clean(p && p.text) }))
      .filter((p) => {
        if (!p.text) return false;
        // Drop degenerate prompts: too short, no spaces (bare keyword), or dupes.
        if (p.text.length < 12) return false;
        if (!/\s/.test(p.text)) return false;
        const key = p.text.toLowerCase().replace(/[^a-z0-9 ]/g, '');
        if (seen.has(key)) return false;
        seen.add(key);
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
    return { prompts, source: 'llm' };
  } catch (e) {
    const prompts = kwList.slice(0, count).map((k, i) => ({
      id: 'p' + i,
      text: (INTENT_TEMPLATES[k.intent] || INTENT_TEMPLATES.informational)(k.phrase),
      intent: k.intent || 'informational',
      keyword: k.phrase,
      commercialScore: 5,
    }));
    return { prompts, source: 'heuristic', error: e.message };
  }
}
