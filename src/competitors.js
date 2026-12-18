// Competitor discovery: ask the analysis LLM for a brand's closest DIRECT
// competitors, given whatever context we have (brand, domain, site themes).
// Returns normalized { name, domain } entries, self/directories filtered out.

import { analyzeJSON, hasAnalysisModel } from './llm.js';
import { domainOf } from './crawl.js';

// Domains that are review sites / directories / marketplaces, never "competitors".
const BLOCKLIST = [
  'g2.com', 'capterra.com', 'clutch.co', 'trustpilot.com', 'getapp.com', 'softwareadvice.com',
  'sortlist.com', 'goodfirms.co', 'themanifest.com', 'crunchbase.com', 'wikipedia.org',
  'reddit.com', 'quora.com', 'medium.com', 'youtube.com', 'linkedin.com', 'facebook.com',
  'amazon.com', 'google.com', 'gartner.com', 'forbes.com',
];

export async function discoverCompetitors({ brandName, domain, keywords = [], themes = [], context = '', count = 5 }) {
  if (!hasAnalysisModel()) return { competitors: [], source: 'none' };
  const self = domainOf(domain || '');
  const kw = keywords.map((k) => (typeof k === 'string' ? k : k && k.phrase)).filter(Boolean).slice(0, 24);
  const th = themes.map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean).slice(0, 10);

  const system = `You are a market analyst. Given a company, identify its closest DIRECT competitors — real, operating companies that sell a similar product or service to the same kind of buyer. For each, give the brand name and its primary website domain only (e.g. "hubspot.com", never a full URL or a path). Rules: never include the company itself; never include review sites, directories, marketplaces or aggregators (g2, capterra, clutch, sortlist, goodfirms, trustpilot, crunchbase, wikipedia, amazon, reddit, etc.); prefer well-known, close competitors over tangential ones. If you are unsure of a real competitor, return fewer rather than inventing one.`;

  const user = `Company: ${brandName || '(unknown)'}
Website: ${self || domain || '(unknown)'}
What they do (themes): ${th.join(', ') || '(unknown)'}
Topics / keywords: ${kw.join(', ') || '(unknown)'}
${context ? `Site context:\n${context.slice(0, 1200)}\n` : ''}
List the ${count} closest DIRECT competitors. Return JSON exactly as:
{"competitors":[{"name":"Brand Name","domain":"example.com"}]}`;

  try {
    const out = await analyzeJSON(system, user, { temperature: 0.4 });
    const seen = new Set([self].filter(Boolean));
    const competitors = (out.competitors || [])
      .map((c) => ({ name: String(c?.name || '').trim(), domain: domainOf(c?.domain || c?.name || '') }))
      .filter((c) => {
        if (!c.name || !c.domain) return false;
        if (seen.has(c.domain)) return false;
        if (BLOCKLIST.some((b) => c.domain === b || c.domain.endsWith('.' + b))) return false;
        seen.add(c.domain);
        return true;
      })
      .slice(0, count);
    return { competitors, source: 'llm' };
  } catch (e) {
    return { competitors: [], source: 'error', error: e.message };
  }
}
