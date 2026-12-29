import axios from 'axios';

export class CatalogError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}
type MediaType = 'movie' | 'tv';
type Params = Record<string, string | number | undefined>;
type Availability = { ids: Set<number>; filtered: boolean };
const cache = new Map<string, { expires: number; value: any }>();
const relaxedVoteFloor = new Map<string, { expires: number; floor: number }>();
const pending = new Map<string, Promise<any>>();
let active = 0;
const MAX_UPSTREAM_CONCURRENCY = 8;
const queue: Array<() => void> = [];

/** One bounded queue for upstream requests; duplicate requests share a promise. */
async function cached(key: string, fetcher: () => Promise<any>, ttl = 600_000, dynamicTtl?: (value: any) => number): Promise<any> {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  if (pending.has(key)) return pending.get(key);
  const task = (async () => {
    if (active >= MAX_UPSTREAM_CONCURRENCY) await new Promise<void>(resolve => queue.push(resolve));
    else active++;
    try {
      const value = await fetcher();
      if (cache.size >= 300) cache.delete(cache.keys().next().value!);
      const effectiveTtl = dynamicTtl ? dynamicTtl(value) : ttl;
      cache.set(key, { value, expires: Date.now() + effectiveTtl });
      return value;
    } finally {
      const next = queue.shift();
      if (next) next(); else active--;
    }
  })();
  pending.set(key, task);
  try { return await task; } finally { pending.delete(key); }
}

async function request(url: string, params: Params = {}, timeout = 12_000) {
  for (let attempt = 0; ; attempt++) {
    try { return (await axios.get(url, { params, timeout })).data; }
    catch (error) {
      if (!axios.isAxiosError(error)) throw error;
      const status = error.response?.status;
      if (status === 429 && attempt < 2) {
        const retry = Number(error.response?.headers['retry-after']);
        await new Promise(resolve => setTimeout(resolve, Math.min(Number.isFinite(retry) && retry > 0 ? retry * 1000 : 750 * 2 ** attempt, 4000)));
        continue;
      }
      throw new CatalogError(status === 404 ? 'Título não encontrado.' : 'Não foi possível consultar o catálogo. Tente novamente.', status === 404 ? 404 : status === 429 ? 429 : 502);
    }
  }
}

export function providerBase() {
  return (process.env.WAREZCDN_BASE_URL || process.env.STREAMING_BASE_URL || 'https://warezcdn.sbs').replace(/\/+$/, '');
}

/**
 * The streaming host can reject serverless/data-centre IPs. Its availability
 * list is optional metadata: TMDB must keep the catalogue usable when it is
 * unavailable. A failed check is cached briefly to avoid retrying it for every
 * request in the same serverless instance.
 */
const AVAILABILITY_SUCCESS_TTL = 20 * 60_000; // 20 minutes
const AVAILABILITY_FAILURE_TTL = 60_000; // 1 minute

async function availability(type: MediaType): Promise<Availability> {
  return cached(
    `available:${type}`,
    async () => {
      try {
        // Fail well before a serverless invocation can be terminated by Vercel.
        const data = await request(`${providerBase()}/lista`, { category: type === 'movie' ? 'filme' : 'serie', type: 'tmdb', format: 'json' }, 4_000);
        if (!Array.isArray(data)) throw new CatalogError('A lista do provedor está temporariamente indisponível.');
        return { ids: data.map(Number).filter((id: number) => Number.isSafeInteger(id) && id > 0), filtered: true };
      } catch (error) {
        // Do not expose provider details or turn a catalogue request into a 502.
        console.warn(`[catalog] Availability list unavailable for ${type}; serving unfiltered TMDB results.`, error instanceof Error ? error.message : error);
        return { ids: [], filtered: false };
      }
    },
    AVAILABILITY_SUCCESS_TTL,
    (val: { filtered: boolean }) => (val.filtered ? AVAILABILITY_SUCCESS_TTL : AVAILABILITY_FAILURE_TTL),
  ).then((value: { ids: number[]; filtered: boolean }) => ({ ids: new Set(value.ids), filtered: value.filtered }));
}

export async function availableIds(type: MediaType): Promise<Set<number>> {
  return (await availability(type)).ids;
}

async function metadata(path: string, params: Params = {}) {
  // Preserve the existing server-side key fallback; an owned key is preferred.
  const key = process.env.TMDB_API_KEY || await cached('metadata-key', async () => {
    const provider = require('freekeys');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const keys: any = await Promise.race([(provider.default || provider)(), new Promise((_, reject) => { timer = setTimeout(() => reject(new CatalogError('Configure TMDB_API_KEY no servidor.', 503)), 8000); })]);
      return keys?.tmdb_key;
    } finally { if (timer) clearTimeout(timer); }
  }, 3_600_000);
  if (!key) throw new CatalogError('Configure TMDB_API_KEY no servidor para carregar as informações do catálogo.', 503);
  return cached(`metadata:${path}:${JSON.stringify(params)}`, () => request(`https://api.themoviedb.org/3${path}`, { language: 'pt-BR', ...params, api_key: key }));
}

export function normalizeItem(item: any, type: MediaType) {
  const title =
    (typeof item.title === 'string' && item.title.trim()) ||
    (typeof item.name === 'string' && item.name.trim()) ||
    (typeof item.original_title === 'string' && item.original_title.trim()) ||
    (typeof item.original_name === 'string' && item.original_name.trim()) ||
    'Sem título';
  return {
    ...item,
    media_type: type,
    title,
    ...(type === 'tv' ? { name: (typeof item.name === 'string' && item.name.trim()) || title } : {}),
    release_date: item.release_date || item.first_air_date || '',
  };
}

export function pageNumber(value: unknown) {
  if (value === undefined) return 1;
  const page = Number(value);
  if (!Number.isInteger(page) || page < 1 || page > 500) throw new CatalogError('A página deve estar entre 1 e 500.', 400);
  return page;
}

const TARGET_PAGE_SIZE = 20;
const MAX_AGGREGATION_PAGES = 4;

export async function catalogList(type: MediaType, path: string, params: Params) {
  const [data, available] = await Promise.all([metadata(path, params), availability(type)]);
  const totalPages = Math.min(data.total_pages || 0, 500);
  const startPage = Number(params.page || data.page || 1);

  if (!available.filtered) {
    return {
      ...data,
      total_pages: totalPages,
      results: (data.results || []).map((item: any) => normalizeItem(item, type)),
      availability_filtered: false,
    };
  }

  const seen = new Set<number>();
  const collected: any[] = [];
  const collect = (rawItems: any[]) => {
    for (const item of rawItems) {
      if (available.ids.has(item.id) && !seen.has(item.id)) {
        seen.add(item.id);
        collected.push(normalizeItem(item, type));
      }
    }
  };

  let rawBatch: any[] = data.results || [];
  collect(rawBatch);

  // Server-side re-aggregation: when availability filtering leaves fewer than 20 items
  // on a full TMDB page, pull subsequent pages automatically to avoid sparse/empty grids.
  let currentPage = startPage;
  let extraFetched = 0;
  while (
    collected.length < TARGET_PAGE_SIZE &&
    rawBatch.length >= TARGET_PAGE_SIZE &&
    available.ids.size > collected.length &&
    currentPage < totalPages &&
    extraFetched < MAX_AGGREGATION_PAGES
  ) {
    currentPage++;
    extraFetched++;
    try {
      const nextData = await metadata(path, { ...params, page: currentPage });
      rawBatch = nextData?.results || [];
      collect(rawBatch);
    } catch {
      break;
    }
  }

  return {
    ...data,
    page: startPage,
    total_pages: totalPages,
    results: collected,
    availability_filtered: true,
  };
}

/** Same route contract in Express and Vercel. Pagination remains TMDB pagination after filtering. */
export async function catalogRoute(type: MediaType, parts: string[], query: Params) {
  const [first, second, third] = parts;
  const page = pageNumber(query.page);
  const search = String(query.query || query.q || '').trim().slice(0, 200);
  if (/^\d+$/.test(first || '')) {
    const id = Number(first);
    if (!Number.isSafeInteger(id) || id < 1) throw new CatalogError('ID inválido.', 400);
    const available = await availability(type);
    if (available.filtered && !available.ids.has(id)) throw new CatalogError('Este título não está no catálogo disponível.', 404);
    const path = `/${type}/${id}`;
    const append = type === 'movie' ? 'external_ids,release_dates' : 'external_ids,content_ratings';
    if (!second && parts.length === 1) return normalizeItem(await metadata(path, { append_to_response: append }), type);
    if (parts.length === 2 && ['credits', 'videos'].includes(second)) return metadata(`${path}/${second}`);
    if (parts.length === 2 && ['similar', 'recommendations'].includes(second)) return catalogList(type, `${path}/${second}`, { page });
    if (type === 'tv' && second === 'season' && parts.length === 3 && /^\d+$/.test(third)) return metadata(`${path}/season/${Number(third)}`);
    throw new CatalogError('Recurso não encontrado.', 404);
  }
  if (parts.length !== 1) throw new CatalogError('Rota não encontrada.', 404);
  if (first === 'genres') return metadata(`/genre/${type}/list`);
  if (first === 'search-multi') {
    if (!search) throw new CatalogError('Informe um termo de busca.', 400);
    const [data, movies, series] = await Promise.all([metadata('/search/multi', { query: search, page }), availability('movie'), availability('tv')]);
    return {
      ...data,
      total_pages: Math.min(data.total_pages || 0, 500),
      results: data.results
        .filter((item: any) => item.media_type === 'movie' ? !movies.filtered || movies.ids.has(item.id) : item.media_type === 'tv' && (!series.filtered || series.ids.has(item.id)))
        .map((item: any) => normalizeItem(item, item.media_type)),
      availability_filtered: movies.filtered && series.filtered,
    };
  }
  if (first === 'search') {
    if (!search) throw new CatalogError('Informe um termo de busca.', 400);
    return catalogList(type, `/search/${type}`, { query: search, page });
  }
  if (first === 'genre' || first === 'discover') {
    const media = query.type === 'tv' ? 'tv' : type;
    const params: Params = { page };
    for (const key of ['sort_by', 'with_genres', 'primary_release_year', 'first_air_date_year', 'vote_average.gte', 'vote_count.gte', 'with_original_language']) {
      if (query[key] !== undefined) params[key] = query[key];
    }
    if (query.genreId) params.with_genres = query.genreId;
    if (query.sortBy) params.sort_by = query.sortBy;
    if (media === 'tv' && typeof params.sort_by === 'string') params.sort_by = params.sort_by.replace('primary_release_date', 'first_air_date').replace('release_date', 'first_air_date').replace('original_title', 'original_name');
    let injectedMinVotes = false;
    const voteFloorKey = `${media}:${params.sort_by || ''}:${params.with_genres || ''}:${params.primary_release_year || ''}:${params.first_air_date_year || ''}:${params.with_original_language || ''}:${params['vote_average.gte'] || ''}`;
    if (typeof params.sort_by === 'string' && params.sort_by.startsWith('vote_average') && params['vote_count.gte'] === undefined) {
      const remembered = relaxedVoteFloor.get(voteFloorKey);
      if (remembered && remembered.expires > Date.now()) {
        params['vote_count.gte'] = remembered.floor;
      } else {
        const narrowingCount = [
          params.with_genres,
          params.primary_release_year,
          params.first_air_date_year,
          params.with_original_language,
        ].filter((v) => v !== undefined && String(v).trim() !== '').length;
        const safeFloor =
          narrowingCount >= 2
            ? (media === 'tv' ? 10 : 20)
            : narrowingCount === 1
              ? (media === 'tv' ? 30 : 50)
              : (media === 'tv' ? 100 : 200);
        params['vote_count.gte'] = safeFloor;
        injectedMinVotes = true;
      }
    }
    const result = await catalogList(media, `/discover/${media}`, params);
    if (injectedMinVotes && page === 1 && Array.isArray(result.results) && result.results.length === 0 && Number(params['vote_count.gte']) > 5) {
      if (relaxedVoteFloor.size >= 200) relaxedVoteFloor.delete(relaxedVoteFloor.keys().next().value!);
      relaxedVoteFloor.set(voteFloorKey, { floor: 5, expires: Date.now() + 600_000 });
      return catalogList(media, `/discover/${media}`, { ...params, 'vote_count.gte': 5 });
    }
    return result;
  }
  const routes: Record<string, string> = { trending: `/trending/${type}/week`, popular: `/${type}/popular`, 'top-rated': `/${type}/top_rated`, latest: `/${type}/${type === 'movie' ? 'now_playing' : 'on_the_air'}`, 'now-playing': `/${type}/${type === 'movie' ? 'now_playing' : 'on_the_air'}`, upcoming: `/${type}/${type === 'movie' ? 'upcoming' : 'on_the_air'}` };
  if (!routes[first]) throw new CatalogError('Rota não encontrada.', 404);
  return catalogList(type, routes[first], { page });
}

export function applyPlayerHash(rawUrl: string, hideEpisodes = false): string {
  const base = rawUrl.split('#')[0];
  return `${base}#color:a78bfa#noLink#transparent${hideEpisodes ? '#noEpList' : ''}`;
}

export function sanitizeProviderPlaybackUrl(raw: unknown, hideEpisodes = false): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(?:javascript|data):/i.test(trimmed)) return null;
  try {
    const base = providerBase();
    const expectedOrigin = new URL(base).origin;
    const parsed = new URL(trimmed, `${base}/`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.origin !== expectedOrigin) return null;
    return applyPlayerHash(parsed.toString(), hideEpisodes);
  } catch {
    return null;
  }
}

export function playerUrl(type: MediaType, id: string, season?: string, episode?: string) {
  if (!(type === 'movie' ? /^(?:tt\d{7,}|[1-9]\d*)$/ : /^[1-9]\d*$/).test(id)) throw new CatalogError('ID inválido.', 400);
  if (season !== undefined && !/^\d+$/.test(season)) throw new CatalogError('Temporada inválida.', 400);
  if (episode !== undefined && (!season || !/^[1-9]\d*$/.test(episode))) throw new CatalogError('Episódio inválido.', 400);
  const path = `${providerBase()}/${type === 'movie' ? 'filme' : 'serie'}/${id}${type === 'tv' && season !== undefined ? `/${season}${episode !== undefined ? `/${episode}` : ''}` : ''}`;
  return applyPlayerHash(path, type === 'tv');
}

const CHANNELS_TTL_MS = 5 * 60_000;
const EVENTS_TTL_MS = 2 * 60_000;

export interface LiveChannel {
  id: string;
  name: string;
  logo: string | null;
  category: string;
  streamUrl: string;
}

export interface LiveEvent {
  id: string;
  title: string;
  sport: string;
  competition: string;
  status: 'live' | 'upcoming' | 'finished';
  startTime: string | null;
  eventLogo: string | null;
  competitionLogo: string | null;
  playEventUrl: string;
}

export interface LiveCategory {
  id: string;
  name: string;
  count?: number;
}

function unwrapList(data: any): any[] {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['data', 'results', 'items', 'channels', 'canais', 'events', 'eventos', 'categories', 'categorias']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function safeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed, `${providerBase()}/`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

const ADULT_CATEGORY_RE = /^(?:adulto|adult|xxx|18\+)$|\bxxx\b/i;
const ADULT_NAME_RE = /\b(?:sexy\s*hot|playboy|venus|sextreme|hustler|private|penthouse|xxx)\b/i;

const PRIORITY_CATEGORIES = ['canais abertos', 'esportes', 'filmes', 'séries', 'series', 'notícias', 'noticias', 'variedades', 'documentários', 'infantil'];

function sortCategories(cats: LiveCategory[]): LiveCategory[] {
  return [...cats].sort((a, b) => {
    const ia = PRIORITY_CATEGORIES.indexOf(a.name.toLowerCase());
    const ib = PRIORITY_CATEGORIES.indexOf(b.name.toLowerCase());
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.name.localeCompare(b.name, 'pt-BR');
  });
}

function normalizeCategories(raw: any): LiveCategory[] {
  const list = unwrapList(raw);
  const seen = new Set<string>();
  const out: LiveCategory[] = [];
  for (const entry of list) {
    const rawName = typeof entry === 'string'
      ? entry.trim()
      : String(entry?.name || entry?.title || entry?.category || entry?.genre || entry?.sport || entry?.label || '').trim();
    const name = /^realitys?$/i.test(rawName) ? 'Reality Shows' : rawName;
    if (!name || ADULT_CATEGORY_RE.test(name)) continue;
    const id = typeof entry === 'object' && entry !== null && (entry.slug || entry.id)
      ? String(entry.slug ?? entry.id).trim()
      : name.toLowerCase();
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const count = typeof entry === 'object' && entry !== null && Number.isFinite(Number(entry.count))
      ? Number(entry.count)
      : undefined;
    out.push({ id, name, ...(count !== undefined ? { count } : {}) });
  }
  return sortCategories(out);
}

function normalizeChannel(raw: any, index: number): LiveChannel | null {
  if (!raw || typeof raw !== 'object' || raw.is_active === false) return null;
  const rawCategory = String(raw.category || raw.genre || raw.group || raw.categoria || 'Geral').trim() || 'Geral';
  const category = /^realitys?$/i.test(rawCategory) ? 'Reality Shows' : rawCategory;
  const name = String(raw.name || raw.title || raw.channel || raw.canal || '').trim() || `Canal ${index + 1}`;
  if (ADULT_CATEGORY_RE.test(category) || ADULT_NAME_RE.test(name)) return null;
  const slug = typeof raw.slug === 'string' && /^[a-z0-9_-]+$/i.test(raw.slug.trim()) ? raw.slug.trim() : null;
  const candidateUrl =
    raw.embed_url ?? raw.url ?? raw.embed ?? raw.player_url ?? raw.play_url ?? raw.link ?? (slug ? `${providerBase()}/canal/${slug}` : null);
  const streamUrl = sanitizeProviderPlaybackUrl(candidateUrl, false);
  if (!streamUrl) return null;
  const id = String(raw.id ?? raw.slug ?? `ch-${index + 1}`);
  const logo = safeImageUrl(raw.logo_url || raw.logo || raw.image || raw.poster || raw.icon || raw.channel_logo);
  return { id, name, logo, category, streamUrl };
}

function normalizeEventStatus(raw: unknown): 'live' | 'upcoming' | 'finished' {
  const s = String(raw || '').trim().toLowerCase();
  if (['live', 'ao vivo', 'aovivo', 'playing', 'in_progress', 'ongoing', '1', 'true'].includes(s)) return 'live';
  if (['finished', 'ended', 'encerrado', 'finalizado', 'completed'].includes(s)) return 'finished';
  return 'upcoming';
}

function normalizeEvent(raw: any, index: number): LiveEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidateUrl = raw.play_event_url ?? raw.embed_url ?? raw.embed ?? raw.player_url ?? raw.url ?? raw.link;
  const playEventUrl = sanitizeProviderPlaybackUrl(candidateUrl, false);
  if (!playEventUrl) return null;
  const title = String(raw.title || raw.name || raw.event || raw.match || '').trim() || `Evento ${index + 1}`;
  const sport = String(raw.sport || raw.category || raw.esporte || 'Esportes').trim() || 'Esportes';
  const competition = String(raw.competition || raw.league || raw.tournament || raw.campeonato || '').trim();
  const status = normalizeEventStatus(raw.status ?? (raw.is_live ? 'live' : 'upcoming'));
  const startTime = typeof (raw.start_time ?? raw.startTime ?? raw.time ?? raw.date ?? raw.hora) === 'string'
    ? String(raw.start_time ?? raw.startTime ?? raw.time ?? raw.date ?? raw.hora).trim() || null
    : null;
  const eventLogo = safeImageUrl(raw.event_logo || raw.logo || raw.image || raw.thumbnail);
  const competitionLogo = safeImageUrl(raw.competition_logo || raw.league_logo || raw.tournament_logo);
  const id = String(raw.id ?? raw.slug ?? `ev-${index + 1}`);
  return { id, title, sport, competition, status, startTime, eventLogo, competitionLogo, playEventUrl };
}

function parseLimit(value: unknown, max = 200): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return undefined;
  return Math.min(n, max);
}

async function fetchLiveLista(params: Params, ttl: number): Promise<any> {
  const key = `lista:${JSON.stringify(params)}`;
  return cached(
    key,
    async () => {
      try {
        return await request(`${providerBase()}/lista`, params, 6_000);
      } catch (error) {
        console.warn('[catalog] Live lista unavailable:', error instanceof Error ? error.message : error);
        return null;
      }
    },
    ttl,
    (val) => (val === null ? AVAILABILITY_FAILURE_TTL : ttl),
  );
}

export async function streamingRoute(parts: string[], query: Params) {
  const [first, id, season, episode] = parts;
  if (first === 'servers' && parts.length === 1) return [{ id: 'warezcdn', name: 'Player padrão' }];
  if (first === 'calendar' && parts.length === 1) return cached('calendar', () => request(`${providerBase()}/calendario.php`));
  if (first === 'list' && parts.length === 1) {
    if (!['filme', 'movie', 'serie', 'series'].includes(String(query.category))) throw new CatalogError('Selecione filmes ou séries.', 400);
    return [...await availableIds(['filme', 'movie'].includes(String(query.category)) ? 'movie' : 'tv')];
  }
  if (first === 'channels' && parts.length === 1) {
    const q = String(query.q || '').trim().slice(0, 100);
    const genre = String(query.genre || '').trim().slice(0, 80);
    const limit = parseLimit(query.limit);
    const params: Params = { category: 'canais', format: 'json' };
    if (q) params.q = q;
    if (genre) params.genre = genre;
    if (limit) params.limit = limit;
    const raw = await fetchLiveLista(params, CHANNELS_TTL_MS);
    if (raw === null) return { items: [], total: 0, unavailable: true };
    let items = unwrapList(raw)
      .map((item, idx) => normalizeChannel(item, idx))
      .filter((item): item is LiveChannel => item !== null);
    if (genre) {
      const g = genre.toLowerCase();
      items = items.filter((c) => c.category.toLowerCase() === g || c.category.toLowerCase().includes(g));
    }
    if (q) {
      const needle = q.toLowerCase();
      items = items.filter((c) => c.name.toLowerCase().includes(needle) || c.category.toLowerCase().includes(needle));
    }
    if (limit) items = items.slice(0, limit);
    return { items, total: items.length };
  }
  if (first === 'channel-categories' && parts.length === 1) {
    const raw = await fetchLiveLista({ category: 'channel_categories', format: 'json' }, CHANNELS_TTL_MS);
    if (raw === null) return { categories: [], unavailable: true };
    return { categories: normalizeCategories(raw) };
  }
  if (first === 'events' && parts.length === 1) {
    const sport = String(query.sport || '').trim().slice(0, 80);
    const status = String(query.status || '').trim().toLowerCase().slice(0, 30);
    const q = String(query.q || '').trim().slice(0, 100);
    const limit = parseLimit(query.limit);
    const params: Params = { category: 'eventos', format: 'json' };
    if (sport) params.sport = sport;
    if (status) params.status = status;
    if (q) params.q = q;
    if (limit) params.limit = limit;
    const raw = await fetchLiveLista(params, EVENTS_TTL_MS);
    if (raw === null) return { items: [], total: 0, unavailable: true };
    let items = unwrapList(raw)
      .map((item, idx) => normalizeEvent(item, idx))
      .filter((item): item is LiveEvent => item !== null);
    if (sport) {
      const sp = sport.toLowerCase();
      items = items.filter((e) => e.sport.toLowerCase() === sp || e.sport.toLowerCase().includes(sp));
    }
    if (status && ['live', 'upcoming', 'finished'].includes(status)) {
      items = items.filter((e) => e.status === status);
    }
    if (q) {
      const needle = q.toLowerCase();
      items = items.filter((e) =>
        e.title.toLowerCase().includes(needle) ||
        e.competition.toLowerCase().includes(needle) ||
        e.sport.toLowerCase().includes(needle),
      );
    }
    // Keep live events first
    items.sort((a, b) => (a.status === 'live' ? 0 : 1) - (b.status === 'live' ? 0 : 1));
    if (limit) items = items.slice(0, limit);
    return { items, total: items.length };
  }
  if (first === 'event-categories' && parts.length === 1) {
    const raw = await fetchLiveLista({ category: 'event_categories', format: 'json' }, CHANNELS_TTL_MS);
    if (raw === null) return { categories: [], unavailable: true };
    return { categories: normalizeCategories(raw) };
  }
  if ((first === 'movie' && parts.length === 2) || (first === 'series' && parts.length >= 2 && parts.length <= 4)) {
    const url = playerUrl(first === 'movie' ? 'movie' : 'tv', id, season, episode);
    return { streamUrl: url, directUrl: url, mode: 'iframe-direct', server: 'warezcdn' };
  }
  throw new CatalogError('Rota não encontrada.', 404);
}
