import fs from 'node:fs';
import path from 'node:path';
import type {
  TitanCachedSearchOptions,
  TitanSearchCacheStats,
  TitanSearchEvidenceItem,
  TitanSearchProvider,
  TitanSearchResult,
  TitanSearchSource,
} from '../titan/titanTypes.ts';

/**
 * SERVICIO DE BÚSQUEDA EN SERVIDOR CON CACHÉ ACOTADA Y FUENTES ABIERTAS DIRECTAS
 * (src/server/titanSearchService.ts)
 *
 * Consulta únicamente fuentes abiertas directas por HTTP desde el servidor
 * (sin SearXNG, sin OpenSERP, sin servicios locales adicionales ni API keys de pago):
 *   1) Wikipedia API abierta (`es.wikipedia.org` y `en.wikipedia.org`).
 *   2) Wikidata API abierta (`www.wikidata.org/w/api.php`) para entidades y hechos estructurados.
 *   3) DuckDuckGo Instant Answer (`api.duckduckgo.com`) y consulta directa HTML/Lite.
 *   4) Lector web abierto `https://r.jina.ai/<url>` sobre URLs públicas relevantes.
 *   5) Fuentes abiertas temáticas públicas cuando aplique
 *      (OpenAlex, GitHub, Hacker News, RestCountries y Open-Meteo).
 *
 * Persiste resultados combinados en caché local acotada (`.titan-lab/search-cache.json`)
 * con TTL corto y marca explícita de origen (`live-web`, `cache` u `offline-fallback`).
 */

export interface TitanExternalSearchPayload {
  summary: string;
  sources: TitanSearchSource[];
  evidence?: TitanSearchEvidenceItem[];
  provider?: 'live-web' | 'custom' | 'external-grounded';
  providersUsed?: string[];
}

export interface TitanSearchServiceOptions {
  maxEntries?: number;
  defaultTtlMs?: number;
  currentAffairsTtlMs?: number;
  defaultTimeoutMs?: number;
  storageFilePath?: string | null;
  enablePersistence?: boolean;
  externalSearcher?: (
    query: string,
    options: { timeoutMs: number }
  ) => Promise<TitanExternalSearchPayload>;
}

interface CacheEntryRecord {
  normalizedKey: string;
  query: string;
  summary: string;
  sources: TitanSearchSource[];
  evidence: TitanSearchEvidenceItem[];
  provider: 'live-web' | 'custom' | 'external-grounded';
  providersUsed?: string[];
  fetchedAtMs: number;
  expiresAtMs: number;
  ttlMs: number;
}

interface PersistedSearchCacheFile {
  version: 1;
  updatedAt?: string;
  entries: CacheEntryRecord[];
}

interface SourceContribution {
  providerId: string;
  summary: string;
  sources: TitanSearchSource[];
}

const DEFAULT_MAX_CACHE_ENTRIES = 64;
const DEFAULT_SEARCH_TTL_MS = 20 * 60 * 1000; // 20 minutos
const DEFAULT_CURRENT_AFFAIRS_TTL_MS = 15 * 60 * 1000; // 15 minutos para actualidad
const DEFAULT_SEARCH_TIMEOUT_MS = 3800; // 3.8s timeout corto por fuente abierta
const SERVER_USER_AGENT =
  'TitanAssistant/1.0 (OpenHttpLiveSearch/1.0; +https://example.org/titan; mailto:titan-search@example.org)';

function sanitizeSearchText(raw: string, maxLen = 400): string {
  return raw
    .replace(/\b(?:src|examples)\/[a-zA-Z0-9_./-]+\b/gi, '[recurso]')
    .replace(/\b(?:\.titan-memory|\.titan-lab|\.titan-bridge|\.chat-memory|titan-lab)\b/gi, '[almacen]')
    .replace(/(?:\/(?:app|tmp|var|etc|home|Users|usr|opt)\/[^\s"'`]+|[A-Za-z]:\\[^\s"'`]+)/g, '[ruta]')
    .replace(/\b(?:GEMINI_API_KEY|TITAN_BRIDGE_TOKEN|process\.env|\.env)\b/gi, '[reservado]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function ensureSentenceEnd(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '';
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (
      host === '0.0.0.0' ||
      host === '127.0.0.1' ||
      host.startsWith('127.') ||
      host === '::1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function normalizeSearchQueryKey(query: string): string {
  return query
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export function isCurrentAffairsQuery(query: string): boolean {
  const norm = normalizeSearchQueryKey(query);
  return /\b(hoy|actual|actualmente|ahora|reciente|recientes|noticia|noticias|ultimo|ultima|ultimos|ultimas|2025|2026|2027|presidente|presidenta|primer ministro|precio|cotizacion|dolar|clima|tiempo|temperatura|version|vigente|quien es|quien gano|elecciones)\b/.test(
    norm
  );
}

function inferTemporalTag(
  text: string,
  currentYear = new Date().getUTCFullYear()
): TitanSearchEvidenceItem['temporalTag'] {
  const norm = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const recentYearsRe = new RegExp(`\\b(${currentYear}|${currentYear - 1})\\b`);
  if (
    recentYearsRe.test(norm) ||
    /\b(actual|actualmente|hoy|reciente|vigente|ultimo|ultima|en curso|toma de posesion|asumio|pronostico|temperatura actual)\b/.test(
      norm
    )
  ) {
    return 'reciente';
  }
  if (/\b(202[0-9]|vigencia|oficial|constitucion|norma|mandato|wikidata|capital|poblacion)\b/.test(norm)) {
    return 'vigente';
  }
  if (/\b(1[0-9]{3}|200[0-9]|201[0-9]|siglo|historia|historico)\b/.test(norm)) {
    return 'historico';
  }
  return 'sin-fecha';
}

export function buildEvidenceItems(
  summary: string,
  sources: TitanSearchSource[],
  verifiedByExternal: boolean
): TitanSearchEvidenceItem[] {
  const currentYear = new Date().getUTCFullYear();
  const sentences = summary
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => sanitizeSearchText(s, 260))
    .filter((s) => s.length >= 12)
    .slice(0, 6);

  if (sentences.length === 0) {
    return [
      {
        id: 'ev-1',
        statement: sanitizeSearchText(summary || 'Sin evidencia externa confirmada.', 260),
        sourceUri: sources[0]?.uri,
        sourceTitle: sources[0]?.title,
        temporalTag: inferTemporalTag(summary, currentYear),
        verified: verifiedByExternal && sources.length > 0,
      },
    ];
  }

  return sentences.map((sentence, idx) => {
    const matchedSource = sources[idx % Math.max(1, sources.length)];
    return {
      id: `ev-${idx + 1}`,
      statement: sentence,
      ...(matchedSource ? { sourceUri: matchedSource.uri, sourceTitle: matchedSource.title } : {}),
      temporalTag: inferTemporalTag(sentence, currentYear),
      verified: verifiedByExternal && Boolean(matchedSource?.uri),
    };
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': SERVER_USER_AGENT,
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        ...(init.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function buildSearchCoreTerms(rawQuery: string): string {
  const cleaned = rawQuery
    .replace(/[¿?¡!"'()]+/g, ' ')
    .replace(
      /\b(quien es el|quien es la|quien es|cual es el|cual es la|cual es|que es|como esta|actualmente|hoy en dia|por favor)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 3 ? cleaned : rawQuery.replace(/[¿?¡!]+/g, ' ').trim();
}

/* ========================================================================== */
/* 1. WIKIPEDIA API ABIERTA (ES + EN)                                         */
/* ========================================================================== */

interface WikipediaSearchApiResponse {
  query?: {
    search?: Array<{
      pageid?: number;
      title?: string;
      snippet?: string;
      timestamp?: string;
    }>;
  };
}

interface WikipediaPagesApiResponse {
  query?: {
    pages?: Record<
      string,
      {
        pageid?: number;
        title?: string;
        extract?: string;
        fullurl?: string;
        touched?: string;
      }
    >;
  };
}

export async function fetchWikipediaLangLive(
  lang: 'es' | 'en',
  query: string,
  timeoutMs = DEFAULT_SEARCH_TIMEOUT_MS
): Promise<SourceContribution | null> {
  const srTerm = buildSearchCoreTerms(query);
  if (!srTerm) return null;

  const baseApi = `https://${lang}.wikipedia.org/w/api.php`;
  const searchUrl =
    `${baseApi}?action=query&list=search` +
    `&srsearch=${encodeURIComponent(srTerm)}&srlimit=2&format=json&utf8=1`;

  const searchRes = await fetchWithTimeout(
    searchUrl,
    { headers: { Accept: 'application/json' } },
    timeoutMs
  );
  if (!searchRes.ok) return null;

  const searchJson = (await searchRes.json()) as WikipediaSearchApiResponse;
  const searchHits = searchJson?.query?.search ?? [];
  if (!Array.isArray(searchHits) || searchHits.length === 0) return null;

  const pageIds = searchHits
    .map((item) => item.pageid)
    .filter((id): id is number => typeof id === 'number' && id > 0)
    .slice(0, 2);

  const sources: TitanSearchSource[] = [];
  const snippets: string[] = [];

  if (pageIds.length > 0) {
    const extractUrl =
      `${baseApi}?action=query&prop=extracts|info` +
      `&exintro=1&explaintext=1&exsentences=4&inprop=url&pageids=${pageIds.join('|')}&format=json&utf8=1`;
    const extractRes = await fetchWithTimeout(
      extractUrl,
      { headers: { Accept: 'application/json' } },
      timeoutMs
    );
    if (extractRes.ok) {
      const pagesJson = (await extractRes.json()) as WikipediaPagesApiResponse;
      const pagesMap = pagesJson?.query?.pages ?? {};
      for (const pageId of pageIds) {
        const page = pagesMap[String(pageId)];
        if (!page || typeof page.title !== 'string') continue;
        const candidateUrl =
          typeof page.fullurl === 'string' && isSafeExternalHttpUrl(page.fullurl)
            ? page.fullurl
            : `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/\s+/g, '_'))}`;
        const cleanExtract = sanitizeSearchText(page.extract ?? '', 360);
        if (!cleanExtract) continue;
        sources.push({
          title: sanitizeSearchText(`Wikipedia (${lang.toUpperCase()}): ${page.title}`, 120),
          uri: candidateUrl,
          snippet: cleanExtract,
          publishedAt: typeof page.touched === 'string' ? page.touched : undefined,
          reliability: 'alta',
        });
        snippets.push(ensureSentenceEnd(cleanExtract));
      }
    }
  }

  if (snippets.length === 0) {
    for (const hit of searchHits.slice(0, 2)) {
      if (!hit.title) continue;
      const uri = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/\s+/g, '_'))}`;
      const cleanSnippet = sanitizeSearchText(decodeHtmlEntities(hit.snippet ?? ''), 240);
      if (!cleanSnippet) continue;
      sources.push({
        title: sanitizeSearchText(`Wikipedia (${lang.toUpperCase()}): ${hit.title}`, 120),
        uri,
        snippet: cleanSnippet,
        publishedAt: typeof hit.timestamp === 'string' ? hit.timestamp : undefined,
        reliability: 'alta',
      });
      snippets.push(ensureSentenceEnd(`${hit.title}: ${cleanSnippet}`));
    }
  }

  if (sources.length === 0 || snippets.length === 0) return null;
  return {
    providerId: `wikipedia-${lang}`,
    summary: sanitizeSearchText(snippets.join(' '), 700),
    sources,
  };
}

/* ========================================================================== */
/* 2. WIKIDATA API ABIERTA (ENTIDADES Y DATOS ESTRUCTURADOS)                  */
/* ========================================================================== */

interface WikidataSearchResponse {
  search?: Array<{
    id?: string;
    label?: string;
    description?: string;
    concepturi?: string;
  }>;
}

interface WikidataClaimSnak {
  mainsnak?: {
    datavalue?: {
      type?: string;
      value?: unknown;
    };
  };
}

interface WikidataEntitiesResponse {
  entities?: Record<
    string,
    {
      id?: string;
      labels?: Record<string, { value?: string }>;
      descriptions?: Record<string, { value?: string }>;
      claims?: Record<string, WikidataClaimSnak[]>;
    }
  >;
}

function extractWikidataClaimValue(snak?: WikidataClaimSnak): string | null {
  const dv = snak?.mainsnak?.datavalue;
  if (!dv) return null;
  if (dv.type === 'string' && typeof dv.value === 'string') {
    return dv.value;
  }
  if (dv.type === 'time' && dv.value && typeof dv.value === 'object') {
    const t = (dv.value as { time?: string }).time;
    if (typeof t === 'string') {
      const m = t.match(/^[+-]?(\d{4})-(\d{2})-(\d{2})/);
      if (m) return m[2] === '00' ? m[1] : `${m[1]}-${m[2]}-${m[3]}`;
    }
  }
  if (dv.type === 'quantity' && dv.value && typeof dv.value === 'object') {
    const amount = (dv.value as { amount?: string }).amount;
    if (typeof amount === 'string') {
      const num = Number(amount.replace(/^\+/, ''));
      if (Number.isFinite(num)) return num.toLocaleString('es-ES');
    }
  }
  if (dv.type === 'wikibase-entityid' && dv.value && typeof dv.value === 'object') {
    const id = (dv.value as { id?: string }).id;
    return typeof id === 'string' ? id : null;
  }
  return null;
}

export async function fetchWikidataLive(
  query: string,
  timeoutMs = DEFAULT_SEARCH_TIMEOUT_MS
): Promise<SourceContribution | null> {
  const srTerm = buildSearchCoreTerms(query);
  if (!srTerm) return null;

  async function searchEntities(term: string) {
    const searchUrl =
      `https://www.wikidata.org/w/api.php?action=wbsearchentities` +
      `&search=${encodeURIComponent(term)}&language=es&uselang=es&limit=3&format=json`;
    const searchRes = await fetchWithTimeout(
      searchUrl,
      { headers: { Accept: 'application/json' } },
      timeoutMs
    );
    if (!searchRes.ok) return [];
    const searchJson = (await searchRes.json()) as WikidataSearchResponse;
    return (searchJson?.search ?? []).filter((h) => typeof h?.id === 'string' && h.id.startsWith('Q'));
  }

  let hits = await searchEntities(srTerm);
  if (hits.length === 0 && srTerm.includes(' ')) {
    const entityTokens = srTerm
      .replace(/\b(de|la|el|los|las|y|o|del|en|para|sobre|con|su|sus|capital|poblacion|presidente|presidenta|clima|historia)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter((w) => w.length >= 4);
    const fallbackTerm = entityTokens.slice(-2).join(' ') || entityTokens[0];
    if (fallbackTerm && fallbackTerm.toLowerCase() !== srTerm.toLowerCase()) {
      hits = await searchEntities(fallbackTerm);
    }
  }
  if (hits.length === 0) return null;

  const topIds = hits.slice(0, 2).map((h) => h.id!);
  const entitiesUrl =
    `https://www.wikidata.org/w/api.php?action=wbgetentities` +
    `&ids=${topIds.join('|')}&props=labels|descriptions|claims&languages=es|en&format=json`;

  const entRes = await fetchWithTimeout(
    entitiesUrl,
    { headers: { Accept: 'application/json' } },
    timeoutMs
  );
  const entitiesMap = entRes.ok
    ? ((await entRes.json()) as WikidataEntitiesResponse)?.entities ?? {}
    : {};

  // Recoger posibles Q-IDs referenciados en P35 (jefe de estado), P6 (jefe de gobierno), P36 (capital), P39 (cargo)
  const watchedProps: Array<[string, string]> = [
    ['P35', 'jefe de Estado'],
    ['P6', 'jefe de Gobierno'],
    ['P36', 'capital'],
    ['P39', 'cargo'],
    ['P1082', 'población'],
    ['P571', 'fundación'],
    ['P856', 'sitio oficial'],
  ];

  const referencedQids = new Set<string>();
  for (const qid of topIds) {
    const claims = entitiesMap[qid]?.claims ?? {};
    for (const [prop] of watchedProps) {
      const val = extractWikidataClaimValue(claims[prop]?.[0]);
      if (val && /^Q\d+$/.test(val)) referencedQids.add(val);
    }
  }

  const labelLookup: Record<string, string> = {};
  if (referencedQids.size > 0) {
    try {
      const refIds = Array.from(referencedQids).slice(0, 6).join('|');
      const refRes = await fetchWithTimeout(
        `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${refIds}&props=labels&languages=es|en&format=json`,
        { headers: { Accept: 'application/json' } },
        Math.min(timeoutMs, 2500)
      );
      if (refRes.ok) {
        const refJson = (await refRes.json()) as WikidataEntitiesResponse;
        for (const [id, ent] of Object.entries(refJson?.entities ?? {})) {
          const lbl = ent?.labels?.es?.value ?? ent?.labels?.en?.value;
          if (lbl) labelLookup[id] = lbl;
        }
      }
    } catch {
      // Mantiene fallback limpio sin bloquear entidad principal
    }
  }

  const sources: TitanSearchSource[] = [];
  const summaryParts: string[] = [];

  for (const hit of hits.slice(0, 2)) {
    const qid = hit.id!;
    const ent = entitiesMap[qid];
    const label = ent?.labels?.es?.value ?? ent?.labels?.en?.value ?? hit.label ?? qid;
    const desc = ent?.descriptions?.es?.value ?? ent?.descriptions?.en?.value ?? hit.description ?? '';

    const factSegments: string[] = [];
    if (desc) factSegments.push(desc);

    const claims = ent?.claims ?? {};
    for (const [prop, propLabel] of watchedProps) {
      const rawVal = extractWikidataClaimValue(claims[prop]?.[0]);
      if (!rawVal) continue;
      const resolvedVal = /^Q\d+$/.test(rawVal) ? labelLookup[rawVal] : rawVal;
      if (resolvedVal) {
        factSegments.push(`${propLabel}: ${resolvedVal}`);
      }
    }

    const factText = sanitizeSearchText(
      factSegments.length > 0 ? `${label} (${qid}): ${factSegments.join(', ')}` : `${label} (${qid})`,
      260
    );
    const uri = `https://www.wikidata.org/wiki/${encodeURIComponent(qid)}`;
    sources.push({
      title: sanitizeSearchText(`Wikidata: ${label} (${qid})`, 120),
      uri,
      snippet: factText,
      reliability: 'alta',
    });
    summaryParts.push(ensureSentenceEnd(factText));
  }

  if (sources.length === 0) return null;
  return {
    providerId: 'wikidata',
    summary: sanitizeSearchText(summaryParts.join(' '), 550),
    sources,
  };
}

/* ========================================================================== */
/* 3. DUCKDUCKGO INSTANT ANSWER + HTML/LITE                                   */
/* ========================================================================== */

interface DuckDuckGoInstantTopic {
  Text?: string;
  FirstURL?: string;
  Topics?: DuckDuckGoInstantTopic[];
}

interface DuckDuckGoInstantResponse {
  Heading?: string;
  AbstractText?: string;
  AbstractURL?: string;
  AbstractSource?: string;
  Answer?: string;
  Definition?: string;
  DefinitionURL?: string;
  RelatedTopics?: DuckDuckGoInstantTopic[];
}

export async function fetchDuckDuckGoInstantAnswer(
  query: string,
  timeoutMs = DEFAULT_SEARCH_TIMEOUT_MS
): Promise<SourceContribution | null> {
  const apiUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetchWithTimeout(apiUrl, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!res.ok) return null;

  const data = (await res.json()) as DuckDuckGoInstantResponse;
  const sources: TitanSearchSource[] = [];
  const summaryParts: string[] = [];

  const abstractText = sanitizeSearchText(data.AbstractText ?? '', 360);
  const abstractUrl =
    typeof data.AbstractURL === 'string' && isSafeExternalHttpUrl(data.AbstractURL)
      ? data.AbstractURL
      : '';
  if (abstractText && abstractUrl) {
    const title = sanitizeSearchText(
      data.Heading ? `${data.Heading} (${data.AbstractSource || 'DuckDuckGo IA'})` : 'DuckDuckGo Instant Answer',
      120
    );
    sources.push({
      title,
      uri: abstractUrl,
      snippet: abstractText,
      reliability: 'alta',
    });
    summaryParts.push(ensureSentenceEnd(abstractText));
  }

  const directAnswer = sanitizeSearchText(data.Answer || data.Definition || '', 260);
  if (directAnswer) {
    summaryParts.push(ensureSentenceEnd(directAnswer));
    if (
      sources.length === 0 &&
      typeof data.DefinitionURL === 'string' &&
      isSafeExternalHttpUrl(data.DefinitionURL)
    ) {
      sources.push({
        title: sanitizeSearchText(data.Heading || 'Definición DuckDuckGo', 120),
        uri: data.DefinitionURL,
        snippet: directAnswer,
        reliability: 'media',
      });
    }
  }

  const flatTopics: DuckDuckGoInstantTopic[] = [];
  for (const item of data.RelatedTopics ?? []) {
    if (Array.isArray(item?.Topics)) {
      flatTopics.push(...item.Topics);
    } else if (item) {
      flatTopics.push(item);
    }
  }

  for (const topic of flatTopics) {
    if (sources.length >= 3) break;
    const url = typeof topic.FirstURL === 'string' && isSafeExternalHttpUrl(topic.FirstURL)
      ? topic.FirstURL
      : '';
    const txt = sanitizeSearchText(topic.Text ?? '', 220);
    if (!url || !txt || sources.some((s) => s.uri === url)) continue;
    sources.push({
      title: sanitizeSearchText(txt.split(' - ')[0] || 'Tema relacionado', 110),
      uri: url,
      snippet: txt,
      reliability: 'media',
    });
    if (summaryParts.length < 2) {
      summaryParts.push(ensureSentenceEnd(txt));
    }
  }

  if (sources.length === 0 || summaryParts.length === 0) return null;
  return {
    providerId: 'duckduckgo-instant',
    summary: sanitizeSearchText(summaryParts.join(' '), 650),
    sources,
  };
}

function unwrapDuckDuckGoHref(rawHref: string): string | null {
  const decoded = decodeHtmlEntities(rawHref);
  try {
    const resolved = decoded.startsWith('//')
      ? new URL(`https:${decoded}`)
      : new URL(decoded, 'https://duckduckgo.com');
    const uddg = resolved.searchParams.get('uddg');
    const target = uddg ? decodeURIComponent(uddg) : resolved.toString();
    return isSafeExternalHttpUrl(target) ? target : null;
  } catch {
    return null;
  }
}

export function parseDuckDuckGoHtml(html: string): TitanSearchSource[] {
  const sources: TitanSearchSource[] = [];
  const seen = new Set<string>();

  // Formato html.duckduckgo.com/html/
  const resultLinkRegex =
    /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex =
    /<(?:a|div)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi;

  const links: Array<{ uri: string; title: string; index: number }> = [];
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = resultLinkRegex.exec(html)) !== null && links.length < 8) {
    const uri = unwrapDuckDuckGoHref(linkMatch[1]);
    const title = sanitizeSearchText(decodeHtmlEntities(linkMatch[2]), 120);
    if (uri && title && !seen.has(uri)) {
      seen.add(uri);
      links.push({ uri, title, index: linkMatch.index });
    }
  }

  const snippets: Array<{ text: string; index: number }> = [];
  let snipMatch: RegExpExecArray | null;
  while ((snipMatch = snippetRegex.exec(html)) !== null && snippets.length < 10) {
    const text = sanitizeSearchText(decodeHtmlEntities(snipMatch[1]), 280);
    if (text) {
      snippets.push({ text, index: snipMatch.index });
    }
  }

  for (let i = 0; i < links.length && sources.length < 4; i += 1) {
    const item = links[i];
    const nextIndex = links[i + 1]?.index ?? Number.POSITIVE_INFINITY;
    const matchedSnippet = snippets.find((s) => s.index > item.index && s.index < nextIndex);
    sources.push({
      title: item.title,
      uri: item.uri,
      ...(matchedSnippet ? { snippet: matchedSnippet.text } : {}),
      reliability: item.uri.startsWith('https://') ? 'alta' : 'media',
    });
  }

  if (sources.length > 0) return sources;

  // Formato lite.duckduckgo.com/lite/
  const liteLinkRegex =
    /<a[^>]*rel="nofollow"[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi;
  const liteSnippetRegex =
    /<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi;

  const liteLinks: Array<{ uri: string; title: string }> = [];
  while ((linkMatch = liteLinkRegex.exec(html)) !== null && liteLinks.length < 6) {
    const uri = unwrapDuckDuckGoHref(linkMatch[1]);
    const title = sanitizeSearchText(decodeHtmlEntities(linkMatch[2]), 120);
    if (uri && title && !seen.has(uri)) {
      seen.add(uri);
      liteLinks.push({ uri, title });
    }
  }

  const liteSnips: string[] = [];
  while ((snipMatch = liteSnippetRegex.exec(html)) !== null && liteSnips.length < 6) {
    const text = sanitizeSearchText(decodeHtmlEntities(snipMatch[1]), 280);
    if (text) liteSnips.push(text);
  }

  for (let i = 0; i < liteLinks.length && sources.length < 4; i += 1) {
    sources.push({
      title: liteLinks[i].title,
      uri: liteLinks[i].uri,
      ...(liteSnips[i] ? { snippet: liteSnips[i] } : {}),
      reliability: liteLinks[i].uri.startsWith('https://') ? 'alta' : 'media',
    });
  }

  return sources;
}

export async function fetchDuckDuckGoLive(
  query: string,
  timeoutMs = DEFAULT_SEARCH_TIMEOUT_MS
): Promise<SourceContribution | null> {
  const endpoints = [
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=wt-wt`,
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          headers: {
            Accept: 'text/html,application/xhtml+xml',
          },
        },
        timeoutMs
      );
      if (!res.ok) continue;
      const html = await res.text();
      if (!html || html.length < 200) continue;

      const parsedSources = parseDuckDuckGoHtml(html);
      if (parsedSources.length === 0) continue;

      const summaryParts = parsedSources
        .map((s) => ensureSentenceEnd(s.snippet ? `${s.title}: ${s.snippet}` : s.title))
        .filter(Boolean);
      const summary = sanitizeSearchText(summaryParts.slice(0, 3).join(' '), 900);
      if (!summary) continue;

      return {
        providerId: 'duckduckgo-html',
        summary,
        sources: parsedSources,
      };
    } catch {
      // Intenta siguiente endpoint abierto
    }
  }

  return null;
}

/* ========================================================================== */
/* 4. LECTOR WEB ABIERTO r.jina.ai                                            */
/* ========================================================================== */

export function buildJinaReaderUrl(targetUrl: string): string | null {
  if (!isSafeExternalHttpUrl(targetUrl)) return null;
  try {
    const parsed = new URL(targetUrl);
    if (parsed.hostname.toLowerCase() === 'r.jina.ai') return null;
    const cleaned = `${parsed.origin}${parsed.pathname}${parsed.search}`;
    return `https://r.jina.ai/${cleaned}`;
  } catch {
    return null;
  }
}

export function parseJinaReaderText(rawText: string): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      if (line.length < 30) return false;
      if (/^(Title:|URL Source:|Published Time:|Markdown Content:|Warning:|!\[)/i.test(line)) {
        return false;
      }
      if (/^[\-*#=|>[\]`]+$/.test(line)) return false;
      return true;
    })
    .map((line) =>
      line
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[*_`>#]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((line) => line.length >= 30);

  return sanitizeSearchText(lines.slice(0, 3).join(' '), 380);
}

async function fetchJinaReaderExcerpts(
  candidateSources: TitanSearchSource[],
  timeoutMs: number
): Promise<{
  providerUsed: boolean;
  enrichedSnippets: Map<string, string>;
  summaryAddon: string;
}> {
  const targets = candidateSources
    .filter((src) => {
      if (!isSafeExternalHttpUrl(src.uri)) return false;
      try {
        const host = new URL(src.uri).hostname.toLowerCase();
        // Evitar duplicar Wikipedia/Wikidata que ya trajeron extractos oficiales por API
        return (
          !host.endsWith('wikipedia.org') &&
          !host.endsWith('wikidata.org') &&
          !host.includes('r.jina.ai') &&
          !host.includes('api.open-meteo.com')
        );
      } catch {
        return false;
      }
    })
    .slice(0, 2);

  const enrichedSnippets = new Map<string, string>();
  if (targets.length === 0) {
    return { providerUsed: false, enrichedSnippets, summaryAddon: '' };
  }

  const settled = await Promise.allSettled(
    targets.map(async (src) => {
      const jinaUrl = buildJinaReaderUrl(src.uri);
      if (!jinaUrl) return null;
      const res = await fetchWithTimeout(
        jinaUrl,
        {
          headers: {
            Accept: 'text/plain',
            'X-Return-Format': 'text',
          },
        },
        Math.min(timeoutMs, 3500)
      );
      if (!res.ok) return null;
      const body = await res.text();
      const excerpt = parseJinaReaderText(body);
      if (!excerpt || excerpt.length < 40) return null;
      return { uri: src.uri, title: src.title, excerpt };
    })
  );

  const summaryParts: string[] = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled' && outcome.value) {
      enrichedSnippets.set(outcome.value.uri, outcome.value.excerpt);
      summaryParts.push(ensureSentenceEnd(`${outcome.value.title}: ${outcome.value.excerpt}`));
    }
  }

  return {
    providerUsed: enrichedSnippets.size > 0,
    enrichedSnippets,
    summaryAddon: sanitizeSearchText(summaryParts.join(' '), 450),
  };
}

/* ========================================================================== */
/* 5. FUENTES ABIERTAS TEMÁTICAS (OpenAlex, GitHub, HN, RestCountries, Meteo) */
/* ========================================================================== */

const COUNTRY_NAME_MAP: Record<string, string> = {
  colombia: 'colombia',
  mexico: 'mexico',
  méxico: 'mexico',
  espana: 'spain',
  españa: 'spain',
  argentina: 'argentina',
  chile: 'chile',
  peru: 'peru',
  perú: 'peru',
  brasil: 'brazil',
  brazil: 'brazil',
  ecuador: 'ecuador',
  venezuela: 'venezuela',
  uruguay: 'uruguay',
  bolivia: 'bolivia',
  paraguay: 'paraguay',
  panama: 'panama',
  panamá: 'panama',
  'costa rica': 'costa rica',
  'estados unidos': 'united states',
  eeuu: 'united states',
  francia: 'france',
  alemania: 'germany',
  italia: 'italy',
  japon: 'japan',
  japón: 'japan',
  china: 'china',
  canada: 'canada',
  canadá: 'canada',
  'reino unido': 'united kingdom',
};

function detectCountryCandidate(query: string): string | null {
  const norm = normalizeSearchQueryKey(query);
  const asksCountryInfo =
    /\b(pais|capital|poblacion|habitantes|moneda|idioma|idiomas|region|bandera|fronteras)\b/.test(
      norm
    );
  if (!asksCountryInfo) return null;

  for (const [spanishName, apiName] of Object.entries(COUNTRY_NAME_MAP)) {
    const cleanKey = normalizeSearchQueryKey(spanishName);
    if (cleanKey && norm.includes(cleanKey)) {
      return apiName;
    }
  }
  return null;
}

async function fetchRestCountriesLive(
  query: string,
  timeoutMs: number
): Promise<SourceContribution | null> {
  const country = detectCountryCandidate(query);
  if (!country) return null;

  const url = `https://restcountries.com/v3.1/name/${encodeURIComponent(country)}?fields=name,capital,population,region,subregion,currencies,languages`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!res.ok) return null;

  const data = (await res.json()) as Array<{
    name?: { common?: string; official?: string };
    capital?: string[];
    population?: number;
    region?: string;
    subregion?: string;
    currencies?: Record<string, { name?: string; symbol?: string }>;
    languages?: Record<string, string>;
  }>;
  const first = Array.isArray(data) ? data[0] : undefined;
  if (!first?.name?.common) return null;

  const capital = first.capital?.[0] ?? 'no especificada';
  const pop = typeof first.population === 'number' ? first.population.toLocaleString('es-ES') : 's/d';
  const currencies = Object.values(first.currencies ?? {})
    .map((c) => (c.symbol ? `${c.name} (${c.symbol})` : c.name))
    .filter(Boolean)
    .slice(0, 2)
    .join(', ');
  const languages = Object.values(first.languages ?? {}).slice(0, 3).join(', ');
  const text = sanitizeSearchText(
    `${first.name.common}: capital ${capital}, población aprox. ${pop}, región ${first.subregion || first.region || 's/d'}${currencies ? `, moneda ${currencies}` : ''}${languages ? `, idiomas ${languages}` : ''}`,
    280
  );

  return {
    providerId: 'restcountries',
    summary: ensureSentenceEnd(text),
    sources: [
      {
        title: `RestCountries: ${first.name.common}`,
        uri: `https://restcountries.com/v3.1/name/${encodeURIComponent(country)}`,
        snippet: text,
        reliability: 'alta',
      },
    ],
  };
}

function detectWeatherPlace(query: string): string | null {
  const norm = normalizeSearchQueryKey(query);
  if (!/\b(clima|tiempo|temperatura|pronostico|lluvia|grados|humedad)\b/.test(norm)) {
    return null;
  }
  const match = query.match(/(?:clima|tiempo|temperatura|pronostico|lluvia)\s+(?:actual\s+)?(?:en|de|para)\s+([A-Za-zÁÉÍÓÚÜÑáéíóúüñ\s-]{2,40})/i);
  if (match?.[1]) {
    return match[1].replace(/[¿?¡!.,]+$/g, '').trim();
  }
  return null;
}

async function fetchOpenMeteoLive(
  query: string,
  timeoutMs: number
): Promise<SourceContribution | null> {
  const place = detectWeatherPlace(query);
  if (!place) return null;

  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=es&format=json`;
  const geoRes = await fetchWithTimeout(geoUrl, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!geoRes.ok) return null;

  const geoJson = (await geoRes.json()) as {
    results?: Array<{ name?: string; country?: string; latitude?: number; longitude?: number }>;
  };
  const loc = geoJson?.results?.[0];
  if (typeof loc?.latitude !== 'number' || typeof loc?.longitude !== 'number') return null;

  const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m&timezone=auto`;
  const wxRes = await fetchWithTimeout(forecastUrl, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!wxRes.ok) return null;

  const wxJson = (await wxRes.json()) as {
    current?: {
      time?: string;
      temperature_2m?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
    };
  };
  const cur = wxJson?.current;
  if (!cur || typeof cur.temperature_2m !== 'number') return null;

  const label = [loc.name, loc.country].filter(Boolean).join(', ');
  const text = sanitizeSearchText(
    `Clima actual en ${label} (${cur.time ?? 'ahora'}): temperatura ${cur.temperature_2m} °C, humedad ${cur.relative_humidity_2m ?? 's/d'}%, viento ${cur.wind_speed_10m ?? 's/d'} km/h`,
    260
  );

  return {
    providerId: 'open-meteo',
    summary: ensureSentenceEnd(text),
    sources: [
      {
        title: `Open-Meteo: ${label}`,
        uri: forecastUrl,
        snippet: text,
        publishedAt: cur.time,
        reliability: 'alta',
      },
    ],
  };
}

async function fetchOpenAlexLive(
  query: string,
  timeoutMs: number
): Promise<SourceContribution | null> {
  const norm = normalizeSearchQueryKey(query);
  if (
    !/\b(estudio|estudios|paper|papers|cientifico|cientifica|investigacion|articulo|openalex|universidad|neurociencia|genetica|fisica|medicina|biologia|quimica|ia|machine learning|modelo)\b/.test(
      norm
    )
  ) {
    return null;
  }

  const term = buildSearchCoreTerms(query);
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(term)}&per-page=3&select=id,title,publication_year,doi,primary_location`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!res.ok) return null;

  const data = (await res.json()) as {
    results?: Array<{
      id?: string;
      title?: string;
      publication_year?: number;
      doi?: string;
      primary_location?: { landing_page_url?: string };
    }>;
  };
  const works = (data.results ?? []).slice(0, 3);
  if (works.length === 0) return null;

  const sources: TitanSearchSource[] = [];
  const parts: string[] = [];
  for (const work of works) {
    const uriCandidate = work.primary_location?.landing_page_url || work.doi || work.id || '';
    if (!work.title || !isSafeExternalHttpUrl(uriCandidate)) continue;
    const yr = work.publication_year ? ` (${work.publication_year})` : '';
    const line = sanitizeSearchText(`Publicación${yr}: ${work.title}`, 220);
    sources.push({
      title: sanitizeSearchText(`OpenAlex${yr}: ${work.title}`, 120),
      uri: uriCandidate,
      snippet: line,
      reliability: 'alta',
    });
    parts.push(ensureSentenceEnd(line));
  }

  if (sources.length === 0) return null;
  return {
    providerId: 'openalex',
    summary: sanitizeSearchText(parts.join(' '), 600),
    sources,
  };
}

async function fetchGitHubReposLive(
  query: string,
  timeoutMs: number
): Promise<SourceContribution | null> {
  const norm = normalizeSearchQueryKey(query);
  if (
    !/\b(github|repositorio|repo|libreria|framework|sdk|typescript|javascript|python|react|node|rust|golang|docker|kubernetes|vite|npm|codigo abierto|open source)\b/.test(
      norm
    )
  ) {
    return null;
  }

  const cleanedTerm = buildSearchCoreTerms(query)
    .replace(/\b(github|repositorio|repositorios|repo|libreria|framework|en|de|sobre|para|mejor|mejores)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const term = cleanedTerm || buildSearchCoreTerms(query);
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(term)}&sort=stars&per_page=3`;
  const res = await fetchWithTimeout(
    url,
    { headers: { Accept: 'application/vnd.github+json' } },
    timeoutMs
  );
  if (!res.ok) return null;

  const data = (await res.json()) as {
    items?: Array<{
      full_name?: string;
      html_url?: string;
      description?: string;
      stargazers_count?: number;
      updated_at?: string;
    }>;
  };
  const items = (data.items ?? []).slice(0, 3);
  if (items.length === 0) return null;

  const sources: TitanSearchSource[] = [];
  const parts: string[] = [];
  for (const repo of items) {
    if (!repo.full_name || !repo.html_url || !isSafeExternalHttpUrl(repo.html_url)) continue;
    const stars = typeof repo.stargazers_count === 'number' ? `${repo.stargazers_count}★` : '';
    const desc = sanitizeSearchText(repo.description ?? 'Repositorio público', 160);
    const line = `${repo.full_name} (${stars}): ${desc}`;
    sources.push({
      title: sanitizeSearchText(`GitHub: ${repo.full_name}`, 120),
      uri: repo.html_url,
      snippet: line,
      publishedAt: repo.updated_at,
      reliability: 'alta',
    });
    parts.push(ensureSentenceEnd(line));
  }

  if (sources.length === 0) return null;
  return {
    providerId: 'github',
    summary: sanitizeSearchText(parts.join(' '), 600),
    sources,
  };
}

async function fetchHackerNewsLive(
  query: string,
  timeoutMs: number
): Promise<SourceContribution | null> {
  const norm = normalizeSearchQueryKey(query);
  if (
    !/\b(tecnologia|software|startup|inteligencia artificial|openai|anthropic|google|linux|programacion|lanzamiento|hacker news|ciberseguridad|ia)\b/.test(
      norm
    )
  ) {
    return null;
  }

  const cleanedTerm = buildSearchCoreTerms(query)
    .replace(/\b(hacker news|noticias|novedades|recientes|sobre|de|en|para)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const term = cleanedTerm || buildSearchCoreTerms(query);
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(term)}&tags=story&hitsPerPage=3`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!res.ok) return null;

  const data = (await res.json()) as {
    hits?: Array<{
      objectID?: string;
      title?: string;
      url?: string;
      created_at?: string;
      points?: number;
    }>;
  };
  const hits = (data.hits ?? []).slice(0, 3);
  if (hits.length === 0) return null;

  const sources: TitanSearchSource[] = [];
  const parts: string[] = [];
  for (const hit of hits) {
    if (!hit.title) continue;
    const targetUrl =
      hit.url && isSafeExternalHttpUrl(hit.url)
        ? hit.url
        : hit.objectID
          ? `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}`
          : '';
    if (!targetUrl) continue;
    const yr = hit.created_at ? hit.created_at.slice(0, 10) : '';
    const line = sanitizeSearchText(`${hit.title}${yr ? ` (${yr})` : ''}`, 200);
    sources.push({
      title: sanitizeSearchText(`Hacker News: ${hit.title}`, 120),
      uri: targetUrl,
      snippet: line,
      publishedAt: hit.created_at,
      reliability: 'media',
    });
    parts.push(ensureSentenceEnd(line));
  }

  if (sources.length === 0) return null;
  return {
    providerId: 'hacker-news',
    summary: sanitizeSearchText(parts.join(' '), 550),
    sources,
  };
}

/* ========================================================================== */
/* ORQUESTACIÓN PARALELA DE FUENTES ABIERTAS DIRECTAS                         */
/* ========================================================================== */

async function runOpenLiveWebSearch(
  query: string,
  timeoutMs: number
): Promise<TitanExternalSearchPayload> {
  const perSourceTimeout = Math.max(1200, Math.min(4000, timeoutMs));
  const currentAffairs = isCurrentAffairsQuery(query);

  // Fase 1: Todas las fuentes abiertas directas en paralelo con timeout corto
  const settled = await Promise.allSettled([
    fetchWikipediaLangLive('es', query, perSourceTimeout),
    fetchWikipediaLangLive('en', query, perSourceTimeout),
    fetchWikidataLive(query, perSourceTimeout),
    fetchDuckDuckGoInstantAnswer(query, perSourceTimeout),
    fetchDuckDuckGoLive(query, perSourceTimeout),
    fetchRestCountriesLive(query, perSourceTimeout),
    fetchOpenMeteoLive(query, perSourceTimeout),
    fetchOpenAlexLive(query, perSourceTimeout),
    fetchGitHubReposLive(query, perSourceTimeout),
    fetchHackerNewsLive(query, perSourceTimeout),
  ]);

  const byId = new Map<string, SourceContribution>();
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled' && outcome.value) {
      byId.set(outcome.value.providerId, outcome.value);
    }
  }

  const orderedPriority = currentAffairs
    ? [
        'open-meteo',
        'duckduckgo-html',
        'wikipedia-es',
        'wikidata',
        'duckduckgo-instant',
        'hacker-news',
        'github',
        'restcountries',
        'openalex',
        'wikipedia-en',
      ]
    : [
        'open-meteo',
        'restcountries',
        'wikipedia-es',
        'wikidata',
        'duckduckgo-html',
        'duckduckgo-instant',
        'openalex',
        'github',
        'hacker-news',
        'wikipedia-en',
      ];

  const orderedContributions: SourceContribution[] = [];
  for (const id of orderedPriority) {
    const contrib = byId.get(id);
    if (contrib) orderedContributions.push(contrib);
  }

  const combinedSources: TitanSearchSource[] = [];
  const seenUris = new Set<string>();
  const providersUsed: string[] = [];

  for (const contrib of orderedContributions) {
    let addedForProvider = false;
    for (const src of contrib.sources) {
      if (!src?.uri || seenUris.has(src.uri) || !isSafeExternalHttpUrl(src.uri)) continue;
      seenUris.add(src.uri);
      combinedSources.push({ ...src });
      addedForProvider = true;
      if (combinedSources.length >= 8) break;
    }
    if (addedForProvider) providersUsed.push(contrib.providerId);
    if (combinedSources.length >= 8) break;
  }

  // Fase 2: Lector web abierto https://r.jina.ai/<url> sobre URLs públicas relevantes
  const jinaAddon = await fetchJinaReaderExcerpts(combinedSources, perSourceTimeout);
  if (jinaAddon.providerUsed) {
    providersUsed.push('jina-reader');
    for (const src of combinedSources) {
      const enriched = jinaAddon.enrichedSnippets.get(src.uri);
      if (enriched) {
        src.snippet = sanitizeSearchText(
          src.snippet ? `${src.snippet} | ${enriched}` : enriched,
          320
        );
      }
    }
  }

  const summarySegments = [
    ...orderedContributions.map((c) => ensureSentenceEnd(c.summary)),
    ...(jinaAddon.summaryAddon ? [ensureSentenceEnd(jinaAddon.summaryAddon)] : []),
  ].filter(Boolean);

  if (combinedSources.length > 0 && summarySegments.length > 0) {
    const mergedSummary = sanitizeSearchText(summarySegments.join(' '), 1400);
    return {
      summary: mergedSummary,
      sources: combinedSources,
      evidence: buildEvidenceItems(mergedSummary, combinedSources, true),
      provider: 'live-web',
      providersUsed,
    };
  }

  throw new Error('No se pudieron obtener resultados de las fuentes abiertas directas.');
}

/* ========================================================================== */
/* SERVICIO DE CACHÉ Y BÚSQUEDA PARA TITÁN                                    */
/* ========================================================================== */

export function createTitanSearchService(options: TitanSearchServiceOptions = {}) {
  const maxEntries = Math.max(4, Math.min(250, options.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES));
  const hasExplicitDefaultTtl = typeof options.defaultTtlMs === 'number';
  const defaultTtlMs = Math.max(100, options.defaultTtlMs ?? DEFAULT_SEARCH_TTL_MS);
  const currentAffairsTtlMs = Math.max(
    100,
    options.currentAffairsTtlMs ??
      (hasExplicitDefaultTtl ? defaultTtlMs : DEFAULT_CURRENT_AFFAIRS_TTL_MS)
  );
  const defaultTimeoutMs = Math.max(150, options.defaultTimeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS);

  const cache = new Map<string, CacheEntryRecord>();
  let hits = 0;
  let misses = 0;
  let staleFallbacks = 0;
  let offlineFallbacks = 0;
  let evictions = 0;
  let lastUpdatedAt: string | undefined;

  const persistenceEnabled = options.enablePersistence !== false && options.storageFilePath !== null;
  let targetFilePath: string | null = null;
  if (persistenceEnabled) {
    try {
      const explicit =
        typeof options.storageFilePath === 'string' && options.storageFilePath.trim().length > 0
          ? options.storageFilePath.trim()
          : '';
      targetFilePath = explicit
        ? path.resolve(explicit)
        : path.join(path.resolve(process.cwd(), '.titan-lab'), 'search-cache.json');
    } catch {
      targetFilePath = null;
    }
  }

  let persistent = false;

  function loadFromDisk(): void {
    if (!targetFilePath) {
      persistent = false;
      return;
    }
    try {
      if (!fs.existsSync(targetFilePath)) {
        persistent = true;
        return;
      }
      const raw = fs.readFileSync(targetFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedSearchCacheFile>;
      if (parsed && Array.isArray(parsed.entries)) {
        for (const item of parsed.entries.slice(-maxEntries)) {
          if (
            !item ||
            typeof item.normalizedKey !== 'string' ||
            typeof item.query !== 'string' ||
            typeof item.summary !== 'string'
          ) {
            continue;
          }
          const loadedProvider: CacheEntryRecord['provider'] =
            item.provider === 'custom' ||
            item.provider === 'live-web' ||
            item.provider === 'external-grounded'
              ? item.provider
              : 'live-web';
          cache.set(item.normalizedKey, {
            normalizedKey: item.normalizedKey,
            query: sanitizeSearchText(item.query, 240),
            summary: sanitizeSearchText(item.summary, 1400),
            sources: Array.isArray(item.sources) ? item.sources.slice(0, 8) : [],
            evidence: Array.isArray(item.evidence) ? item.evidence.slice(0, 6) : [],
            provider: loadedProvider,
            ...(Array.isArray(item.providersUsed)
              ? { providersUsed: item.providersUsed.filter((p): p is string => typeof p === 'string').slice(0, 12) }
              : {}),
            fetchedAtMs: Number(item.fetchedAtMs) || Date.now(),
            expiresAtMs: Number(item.expiresAtMs) || Date.now() + defaultTtlMs,
            ttlMs: Number(item.ttlMs) || defaultTtlMs,
          });
        }
        if (typeof parsed.updatedAt === 'string') {
          lastUpdatedAt = parsed.updatedAt;
        }
      }
      persistent = true;
    } catch {
      persistent = false;
    }
  }

  function persistToDisk(): void {
    if (!targetFilePath) {
      persistent = false;
      return;
    }
    try {
      fs.mkdirSync(path.dirname(targetFilePath), { recursive: true });
      const payload: PersistedSearchCacheFile = {
        version: 1,
        updatedAt: lastUpdatedAt,
        entries: Array.from(cache.values()).slice(-maxEntries),
      };
      const tmpPath = `${targetFilePath}.tmp-${Date.now().toString(36)}`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmpPath, targetFilePath);
      persistent = true;
    } catch {
      persistent = false;
    }
  }

  loadFromDisk();

  function setEntry(entry: CacheEntryRecord): void {
    if (!cache.has(entry.normalizedKey) && cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) {
        cache.delete(oldestKey);
        evictions += 1;
      }
    }
    cache.delete(entry.normalizedKey);
    cache.set(entry.normalizedKey, entry);
    lastUpdatedAt = new Date().toISOString();
    persistToDisk();
  }

  async function search(
    rawQuery: string,
    searchOptions: TitanCachedSearchOptions = {}
  ): Promise<TitanSearchResult> {
    const startedAt = Date.now();
    const serverTimestamp = new Date().toISOString();
    const cleanQuery = sanitizeSearchText(rawQuery, 260);
    if (!cleanQuery) {
      throw new Error('La consulta de búsqueda no puede estar vacía.');
    }

    const normalizedKey = normalizeSearchQueryKey(cleanQuery) || 'consulta-general';
    const baseTtl = isCurrentAffairsQuery(cleanQuery) ? currentAffairsTtlMs : defaultTtlMs;
    const ttlMs = Math.max(50, searchOptions.ttlMs ?? baseTtl);
    const timeoutMs = Math.max(80, searchOptions.timeoutMs ?? defaultTimeoutMs);
    const allowStaleOnFailure = searchOptions.allowStaleOnFailure !== false;
    const now = Date.now();

    const cached = cache.get(normalizedKey);
    const isFresh = Boolean(cached && cached.expiresAtMs > now);

    if (cached && isFresh && !searchOptions.bypassCache) {
      hits += 1;
      cache.delete(normalizedKey);
      cache.set(normalizedKey, cached);
      return {
        query: cleanQuery,
        normalizedKey,
        summary: cached.summary,
        sources: cached.sources.map((s) => ({ ...s })),
        evidence: cached.evidence.map((e) => ({ ...e })),
        cacheHit: true,
        staleFallback: false,
        offlineFallback: false,
        provider: 'cache',
        sourceOrigin: 'cache',
        ...(cached.providersUsed ? { providersUsed: [...cached.providersUsed] } : {}),
        serverTimestamp,
        fetchedAt: new Date(cached.fetchedAtMs).toISOString(),
        expiresAt: new Date(cached.expiresAtMs).toISOString(),
        ttlMs: cached.ttlMs,
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    misses += 1;

    try {
      if (searchOptions.forceOffline) {
        throw new Error('Modo sin conexión solicitado para búsqueda.');
      }

      const payload = options.externalSearcher
        ? await options.externalSearcher(cleanQuery, { timeoutMs })
        : await runOpenLiveWebSearch(cleanQuery, timeoutMs);

      const cleanSummary = sanitizeSearchText(payload.summary, 1400);
      const cleanSources = Array.isArray(payload.sources)
        ? payload.sources.slice(0, 8).map((s) => ({
            ...s,
            title: sanitizeSearchText(s.title, 120),
            ...(s.snippet ? { snippet: sanitizeSearchText(s.snippet, 320) } : {}),
          }))
        : [];
      const cleanEvidence =
        Array.isArray(payload.evidence) && payload.evidence.length > 0
          ? payload.evidence.slice(0, 6)
          : buildEvidenceItems(cleanSummary, cleanSources, cleanSources.length > 0);

      const resolvedProvider: CacheEntryRecord['provider'] =
        payload.provider ?? (options.externalSearcher ? 'custom' : 'live-web');

      const fetchedAtMs = Date.now();
      const expiresAtMs = fetchedAtMs + ttlMs;
      const entry: CacheEntryRecord = {
        normalizedKey,
        query: cleanQuery,
        summary: cleanSummary,
        sources: cleanSources,
        evidence: cleanEvidence,
        provider: resolvedProvider,
        ...(Array.isArray(payload.providersUsed) ? { providersUsed: [...payload.providersUsed] } : {}),
        fetchedAtMs,
        expiresAtMs,
        ttlMs,
      };
      setEntry(entry);

      return {
        query: cleanQuery,
        normalizedKey,
        summary: entry.summary,
        sources: entry.sources.map((s) => ({ ...s })),
        evidence: entry.evidence.map((e) => ({ ...e })),
        cacheHit: false,
        staleFallback: false,
        offlineFallback: false,
        provider: entry.provider,
        sourceOrigin: 'live-web',
        ...(entry.providersUsed ? { providersUsed: [...entry.providersUsed] } : {}),
        serverTimestamp,
        fetchedAt: new Date(fetchedAtMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        ttlMs,
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    } catch (error) {
      const safeError = sanitizeSearchText(
        error instanceof Error ? error.message : 'Error de fuente de búsqueda.',
        180
      );

      if (cached && allowStaleOnFailure) {
        staleFallbacks += 1;
        return {
          query: cleanQuery,
          normalizedKey,
          summary: cached.summary,
          sources: cached.sources.map((s) => ({ ...s })),
          evidence: cached.evidence.map((e) => ({ ...e })),
          cacheHit: true,
          staleFallback: true,
          offlineFallback: false,
          provider: 'cache',
          sourceOrigin: 'cache',
          ...(cached.providersUsed ? { providersUsed: [...cached.providersUsed] } : {}),
          serverTimestamp,
          fetchedAt: new Date(cached.fetchedAtMs).toISOString(),
          expiresAt: new Date(cached.expiresAtMs).toISOString(),
          ttlMs: cached.ttlMs,
          latencyMs: Math.max(0, Date.now() - startedAt),
          errorDetail: safeError,
        };
      }

      offlineFallbacks += 1;
      const nowIso = new Date().toISOString();
      const fallbackSummary = `Consulta local acotada sobre "${cleanQuery.slice(0, 120)}": no hubo confirmación externa en vivo, por lo que la respuesta requiere validación o matiz explícito.`;
      return {
        query: cleanQuery,
        normalizedKey,
        summary: fallbackSummary,
        sources: [],
        evidence: [
          {
            id: 'ev-offline-1',
            statement: fallbackSummary,
            temporalTag: 'sin-fecha',
            verified: false,
          },
        ],
        cacheHit: false,
        staleFallback: false,
        offlineFallback: true,
        provider: 'offline-fallback',
        sourceOrigin: 'offline-fallback',
        serverTimestamp,
        fetchedAt: nowIso,
        expiresAt: nowIso,
        ttlMs: 0,
        latencyMs: Math.max(0, Date.now() - startedAt),
        errorDetail: safeError,
      };
    }
  }

  function getStats(): TitanSearchCacheStats {
    const totalLookups = hits + misses;
    return {
      enabled: true,
      entriesCount: cache.size,
      maxEntries,
      defaultTtlMs,
      hits,
      misses,
      staleFallbacks,
      offlineFallbacks,
      evictions,
      hitRate: totalLookups > 0 ? Number((hits / totalLookups).toFixed(3)) : 0,
      persistenceMode: persistent ? 'disk' : 'ram-fallback',
      ...(lastUpdatedAt ? { lastUpdatedAt } : {}),
    };
  }

  function listEntries() {
    const now = Date.now();
    return Array.from(cache.values())
      .slice(-20)
      .reverse()
      .map((entry) => ({
        normalizedKey: entry.normalizedKey,
        query: entry.query,
        sourcesCount: entry.sources.length,
        provider: entry.provider,
        ...(entry.providersUsed ? { providersUsed: [...entry.providersUsed] } : {}),
        fresh: entry.expiresAtMs > now,
        fetchedAt: new Date(entry.fetchedAtMs).toISOString(),
        expiresAt: new Date(entry.expiresAtMs).toISOString(),
      }));
  }

  function clearCache(): void {
    cache.clear();
    hits = 0;
    misses = 0;
    staleFallbacks = 0;
    offlineFallbacks = 0;
    evictions = 0;
    lastUpdatedAt = new Date().toISOString();
    persistToDisk();
  }

  const asProvider: TitanSearchProvider = (q, opts) => search(q, opts);

  return {
    search,
    asProvider,
    getStats,
    listEntries,
    clearCache,
  };
}

export type TitanSearchService = ReturnType<typeof createTitanSearchService>;
