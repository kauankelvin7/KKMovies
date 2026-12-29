/* KKMovies — TMDB Movie Service
   Centralized service for all TMDB API calls via backend proxy.
   Dual-layer cache: memory (fast) + localStorage (persistent across reloads).
   Configurable TTLs per content type. */

import api from './api';
import type { Movie, Genre, Credits, Video, TMDBResponse } from '../types/movie';
import axios from 'axios';
import { sanitizeLiveEmbedUrl } from '../player/policy';


/* ---- Dual-Layer Cache ---- */
const LS_PREFIX = 'kk_catalog_v3_';
const DEFAULT_TTL = 5 * 60 * 1000;

const TTL_MAP: Record<string, number> = {
  trending: 10 * 60 * 1000,
  popular: 10 * 60 * 1000,
  'top-rated': 30 * 60 * 1000,
  genres: 60 * 60 * 1000,
  movie: 30 * 60 * 1000,
  series: 30 * 60 * 1000,
  credits: 30 * 60 * 1000,
  search: 5 * 60 * 1000,
  discover: 10 * 60 * 1000,
};

function getTTL(key: string): number {
  for (const prefix of Object.keys(TTL_MAP)) {
    if (key.startsWith(prefix)) return TTL_MAP[prefix];
  }
  return DEFAULT_TTL;
}


const memCache = new Map<string, { data: unknown; timestamp: number }>();
const inFlight = new Map<string, Promise<unknown>>();


function isRetryableError(err: unknown): boolean {
  if (axios.isAxiosError(err)) {
    if (!err.response) return true;
    return err.response.status >= 500 || err.response.status === 429;
  }
  return false;
}

async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  { retries = 2, baseDelayMs = 700 }: { retries?: number; baseDelayMs?: number } = {},
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === retries || !isRetryableError(err)) break;
      await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** attempt));
    }
  }
  throw lastError;
}

function readCacheEntry<T>(key: string): { data: T; timestamp: number; stale: boolean } | null {
  const ttl = getTTL(key);
  const mem = memCache.get(key);
  if (mem) {
    return { data: mem.data as T, timestamp: mem.timestamp, stale: Date.now() - mem.timestamp >= ttl };
  }

  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (raw) {
      const entry = JSON.parse(raw) as { data: T; timestamp: number };
      memCache.set(key, entry);
      return { data: entry.data, timestamp: entry.timestamp, stale: Date.now() - entry.timestamp >= ttl };
    }
  } catch { /* ignore storage errors */ }

  return null;
}

function setCache(key: string, data: unknown) {
  const entry = { data, timestamp: Date.now() };
  memCache.set(key, entry);

  try {
    const json = JSON.stringify(entry);
    if (json.length < 500_000) {
      localStorage.setItem(LS_PREFIX + key, json);
    }
  } catch { /* ignore storage errors */ }

  if (memCache.size > 200) {
    const oldest = [...memCache.entries()].sort((a, b) => a[1].timestamp - b[1].timestamp);
    for (let i = 0; i < 50; i++) {
      memCache.delete(oldest[i][0]);
      try { localStorage.removeItem(LS_PREFIX + oldest[i][0]); } catch { /* ignore storage errors */ }
    }
  }
}

/**
 * Stale-While-Revalidate cache:
 * - Fresh hit: returns immediately.
 * - Stale hit: returns cached data immediately and revalidates in background.
 * - Cache miss: deduplicates concurrent network requests via inFlight.
 */
async function fetchCached<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const hit = readCacheEntry<T>(key);
  if (hit && !hit.stale) return hit.data;

  const revalidate = () => {
    if (inFlight.has(key)) return inFlight.get(key) as Promise<T>;
    const task = retryWithBackoff(fetcher, { retries: 1 }).then((data) => {
      setCache(key, data);
      return data;
    });
    inFlight.set(key, task);
    task.finally(() => inFlight.delete(key));
    return task;
  };

  if (hit && hit.stale) {
    // Serve stale immediately; refresh in background without blocking the UI
    revalidate().catch(() => {});
    return hit.data;
  }

  return revalidate();
}

export function clearApiCache() {
  memCache.clear();
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(LS_PREFIX));
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore storage errors */ }
}

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

export function getImageUrl(path: string | null, size: 'w200' | 'w300' | 'w342' | 'w500' | 'w780' | 'w1280' | 'original' = 'w500'): string {
  if (!path) return '';
  if (path.startsWith('https://image.tmdb.org/t/p/')) return path.replace(/\/t\/p\/[^/]+\//, `/t/p/${size}/`);
  if (/^https?:\/\//.test(path)) return path;
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

export function getBackdropUrl(path: string | null): string {
  return getImageUrl(path, 'w1280');
}

/* ---- Movie Endpoints ---- */

export async function getTrending(page = 1): Promise<TMDBResponse<Movie>> {
  return fetchCached(`trending-${page}`, async () => {
    const { data } = await api.get('/api/movies/trending', { params: { page } });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}

export async function getPopular(page = 1): Promise<TMDBResponse<Movie>> {
  return fetchCached(`popular-${page}`, async () => {
    const { data } = await api.get('/api/movies/popular', { params: { page } });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}

export async function getTopRated(page = 1): Promise<TMDBResponse<Movie>> {
  return fetchCached(`top-rated-${page}`, async () => {
    const { data } = await api.get('/api/movies/top-rated', { params: { page } });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}

export async function getNowPlaying(page = 1): Promise<TMDBResponse<Movie>> {
  return fetchCached(`now-playing-${page}`, async () => {
    const { data } = await api.get('/api/movies/now-playing', { params: { page } });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}

export async function getUpcoming(page = 1): Promise<TMDBResponse<Movie>> {
  return fetchCached(`upcoming-${page}`, async () => {
    const { data } = await api.get('/api/movies/upcoming', { params: { page } });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}

export async function getMoviesByGenre(genreId: number, page = 1): Promise<TMDBResponse<Movie>> {
  return fetchCached(`genre-${genreId}-${page}`, async () => {
    const { data } = await api.get('/api/movies/genre', { params: { genreId, page } });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}


export async function searchMovies(query: string, page = 1): Promise<TMDBResponse<Movie>> {
  const key = `search-${query}-${page}`;
  return fetchCached(key, async () => {
    const { data } = await api.get('/api/movies/search', { params: { query, page } });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}

export async function searchMulti(query: string, page = 1): Promise<TMDBResponse<Movie>> {
  const key = `search-multi-${query}-${page}`;
  return fetchCached(key, async () => {
    const { data } = await api.get('/api/movies/search-multi', { params: { query, page } });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}

export async function getMovieDetails(id: number): Promise<Movie> {
  return fetchCached(`movie-${id}`, async () => {
    const { data } = await api.get(`/api/movies/${id}`);
    return data;
  });
}

export async function getMovieCredits(id: number): Promise<Credits> {
  return fetchCached(`credits-${id}`, async () => {
    const { data } = await api.get(`/api/movies/${id}/credits`);
    return data;
  });
}

export async function getSimilarMovies(id: number): Promise<Movie[]> {
  return fetchCached(`similar-${id}`, async () => {
    const { data } = await api.get(`/api/movies/${id}/similar`);
    return Array.isArray(data) ? data : data.results || [];
  });
}

export async function getRecommendedMovies(id: number): Promise<Movie[]> {
  return fetchCached(`recommended-${id}`, async () => {
    const { data } = await api.get(`/api/movies/${id}/recommendations`);
    return Array.isArray(data) ? data : data.results || [];
  });
}

export async function getMovieVideos(id: number): Promise<Video[]> {
  return fetchCached(`videos-movie-${id}`, async () => {
    const { data } = await api.get(`/api/movies/${id}/videos`);
    return Array.isArray(data) ? data : data.results || [];
  });
}

export async function getSeriesVideos(id: number): Promise<Video[]> {
  return fetchCached(`videos-series-${id}`, async () => {
    const { data } = await api.get(`/api/series/${id}/videos`);
    return Array.isArray(data) ? data : data.results || [];
  });
}

export async function getSeriesCredits(id: number): Promise<Credits> {
  return fetchCached(`credits-series-${id}`, async () => {
    const { data } = await api.get(`/api/series/${id}/credits`);
    return data;
  });
}

export async function getGenres(type: 'movie' | 'tv' = 'movie'): Promise<Genre[]> {
  return fetchCached(`genres-${type}`, async () => {
    const { data } = await api.get(`/api/${type === 'tv' ? 'series' : 'movies'}/genres`);
    return Array.isArray(data) ? data : data.genres || [];
  });
}

export async function discoverMovies(params: {
  page?: number;
  type?: string;
  with_genres?: string;
  sort_by?: string;
  'vote_average.gte'?: number;
  'vote_count.gte'?: number;
  primary_release_year?: number;
  first_air_date_year?: number;
  with_original_language?: string;
  language?: string;
}): Promise<TMDBResponse<Movie>> {
  const normalizedParams = { ...params };
  if (
    normalizedParams.sort_by?.startsWith('vote_average') &&
    normalizedParams['vote_count.gte'] === undefined
  ) {
    const narrowingCount = [
      normalizedParams.with_genres,
      normalizedParams.primary_release_year,
      normalizedParams.first_air_date_year,
      normalizedParams.with_original_language,
    ].filter((v) => v !== undefined && String(v).trim() !== '').length;
    const isTv = normalizedParams.type === 'tv';
    normalizedParams['vote_count.gte'] =
      narrowingCount >= 2 ? (isTv ? 10 : 20) : narrowingCount === 1 ? (isTv ? 30 : 50) : (isTv ? 100 : 200);
  }
  const key = `discover-${JSON.stringify(normalizedParams)}`;
  return fetchCached(key, async () => {
    const { data } = await api.get('/api/movies/discover', { params: normalizedParams });
    return data.results ? data : { page: 1, results: data, total_pages: 1, total_results: data.length };
  });
}

/* ---- Series Endpoints ---- */

export async function getTrendingSeries(page = 1) {
  return fetchCached(`series-trending-${page}`, async () => {
    const { data } = await api.get('/api/series/trending', { params: { page } });
    return data;
  });
}

export async function getPopularSeries(page = 1) {
  return fetchCached(`series-popular-${page}`, async () => {
    const { data } = await api.get('/api/series/popular', { params: { page } });
    return data;
  });
}

export async function getSeriesDetails(id: number) {
  return fetchCached(`series-${id}`, async () => {
    const { data } = await api.get(`/api/series/${id}`);
    return data;
  });
}

export async function getSeriesSeasonDetails(seriesId: number, seasonNumber: number) {
  return fetchCached(`series-${seriesId}-season-${seasonNumber}`, async () => {
    const { data } = await api.get(`/api/series/${seriesId}/season/${seasonNumber}`);
    return data;
  });
}

export async function searchSeries(query: string, page = 1) {
  return fetchCached(`series-search-${query}-${page}`, async () => {
    const { data } = await api.get('/api/series/search', { params: { query, page } });
    return data;
  });
}

/* ---- Streaming URLs ---- */
export type StreamingEmbedServer = 'warezcdn';
const PLAYER_BASE = (import.meta.env.VITE_WAREZCDN_BASE_URL || 'https://warezcdn.sbs').replace(/\/+$/, '');

export function getStreamingUrl(movieId: number, imdbId?: string): string {
  const id = imdbId && /^tt\d{7,}$/.test(imdbId) ? imdbId : String(movieId);
  if (!/^(?:tt\d{7,}|[1-9]\d*)$/.test(id)) throw new Error('ID de filme inválido');
  return `${PLAYER_BASE}/filme/${id}#color:a78bfa#noLink#transparent`;
}

export function getSeriesStreamingUrl(id: number, season?: number, episode?: number): string {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('ID de série inválido');
  if (season !== undefined && (!Number.isInteger(season) || season < 0)) throw new Error('Temporada inválida');
  if (episode !== undefined && (season === undefined || !Number.isInteger(episode) || episode < 1)) throw new Error('Episódio inválido');
  return `${PLAYER_BASE}/serie/${id}${season !== undefined ? `/${season}${episode !== undefined ? `/${episode}` : ''}` : ''}#color:a78bfa#noLink#transparent#noEpList`;
}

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

const ADULT_CHANNEL_RE = /^(?:adulto|adult|xxx|18\+)$|\bxxx\b/i;
const ADULT_CHANNEL_NAME_RE = /\b(?:sexy\s*hot|playboy|venus|sextreme|hustler|private|penthouse|xxx)\b/i;
const CHANNEL_CATEGORY_PRIORITY = [
  'canais abertos',
  'esportes',
  'filmes',
  'séries',
  'series',
  'notícias',
  'noticias',
  'variedades',
  'documentários',
  'infantil',
  'desenhos',
  '24 horas',
];

function sortLiveCategories(categories: LiveCategory[]): LiveCategory[] {
  return [...categories]
    .filter((c) => c.name && !ADULT_CHANNEL_RE.test(c.name))
    .sort((a, b) => {
      const ia = CHANNEL_CATEGORY_PRIORITY.indexOf(a.name.toLowerCase());
      const ib = CHANNEL_CATEGORY_PRIORITY.indexOf(b.name.toLowerCase());
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.name.localeCompare(b.name, 'pt-BR');
    });
}

function normalizeChannelCategory(raw: unknown): string {
  const value = String(raw || 'Geral').trim() || 'Geral';
  return /^realitys?$/i.test(value) ? 'Reality Shows' : value;
}

function normalizeRawChannels(raw: unknown): LiveChannel[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).items as unknown[]) ||
        ((raw as Record<string, unknown>).data as unknown[]) ||
        ((raw as Record<string, unknown>).channels as unknown[]) ||
        []
      : [];
  if (!Array.isArray(list)) return [];

  const out: LiveChannel[] = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i] as Record<string, unknown> | null;
    if (!entry || typeof entry !== 'object' || entry.is_active === false) continue;
    const category = normalizeChannelCategory(entry.category || entry.genre);
    const name = String(entry.name || entry.title || `Canal ${i + 1}`).trim();
    if (!name || ADULT_CHANNEL_RE.test(category) || ADULT_CHANNEL_NAME_RE.test(name)) continue;

    const rawUrl = String(entry.streamUrl || entry.embed_url || entry.url || entry.embed || '').trim();
    const streamUrl = sanitizeLiveEmbedUrl(rawUrl);
    if (!streamUrl) continue;

    const rawLogo = entry.logo ?? entry.logo_url ?? entry.image ?? null;
    const logo = typeof rawLogo === 'string' && /^https?:\/\//i.test(rawLogo.trim()) ? rawLogo.trim() : null;
    const id = String(entry.id || `ch-${i + 1}`).trim();
    out.push({ id, name, logo, category, streamUrl });
  }
  return out;
}

function deriveCategoriesFromChannels(channels: LiveChannel[]): LiveCategory[] {
  const counts = new Map<string, number>();
  for (const ch of channels) {
    if (!ch.category || ADULT_CHANNEL_RE.test(ch.category)) continue;
    counts.set(ch.category, (counts.get(ch.category) || 0) + 1);
  }
  const list: LiveCategory[] = Array.from(counts.entries()).map(([name, count]) => ({
    id: name.toLowerCase(),
    name,
    count,
  }));
  return sortLiveCategories(list);
}

let cachedAllChannels: { items: LiveChannel[]; expiresAt: number } | null = null;
let inflightAllChannels: Promise<LiveChannel[]> | null = null;

async function loadAllLiveChannels(forceRefresh = false): Promise<LiveChannel[]> {
  if (!forceRefresh && cachedAllChannels && cachedAllChannels.expiresAt > Date.now()) {
    return cachedAllChannels.items;
  }
  if (!forceRefresh && inflightAllChannels) return inflightAllChannels;

  const task = (async (): Promise<LiveChannel[]> => {
    // Layer 1: Backend / Serverless API
    try {
      const { data } = await api.get('/api/streaming/channels', { timeout: 4500 });
      if (!data?.unavailable) {
        const items = normalizeRawChannels(data);
        if (items.length > 0) {
          cachedAllChannels = { items, expiresAt: Date.now() + 5 * 60_000 };
          return items;
        }
      }
    } catch {
      /* Proceed to Layer 2 */
    }

    // Layer 2: Direct browser fetch from residential IP
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch('https://warezcdn.sbs/lista?category=canais&format=json', {
          signal: controller.signal,
        });
        if (res.ok) {
          const json = await res.json();
          const items = normalizeRawChannels(json);
          if (items.length > 0) {
            cachedAllChannels = { items, expiresAt: Date.now() + 5 * 60_000 };
            return items;
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      /* Proceed to Layer 3 (CORS or network error) */
    }

    // Layer 3: Bundled local snapshot (lazy-loaded only when /canais needs it)
    const { default: localChannelsSnapshot } = await import('../data/liveChannels.json');
    const fallbackItems = normalizeRawChannels(localChannelsSnapshot);
    cachedAllChannels = { items: fallbackItems, expiresAt: Date.now() + 5 * 60_000 };
    return fallbackItems;
  })();

  inflightAllChannels = task;
  try {
    return await task;
  } finally {
    inflightAllChannels = null;
  }
}

export function invalidateLiveChannelsCache() {
  cachedAllChannels = null;
}

export async function getLiveChannels(params?: { q?: string; genre?: string; limit?: number; forceRefresh?: boolean }): Promise<{ items: LiveChannel[]; total: number; unavailable?: boolean }> {
  let items = await loadAllLiveChannels(Boolean(params?.forceRefresh));
  if (params?.genre) {
    const g = params.genre.trim().toLowerCase();
    items = items.filter((c) => c.category.toLowerCase() === g || c.category.toLowerCase().includes(g));
  }
  if (params?.q) {
    const needle = params.q.trim().toLowerCase();
    items = items.filter((c) => c.name.toLowerCase().includes(needle) || c.category.toLowerCase().includes(needle));
  }
  const total = items.length;
  if (params?.limit && params.limit > 0) {
    items = items.slice(0, params.limit);
  }
  return { items, total, unavailable: false };
}

export async function getLiveChannelCategories(forceRefresh = false): Promise<{ categories: LiveCategory[]; unavailable?: boolean }> {
  try {
    const { data } = await api.get('/api/streaming/channel-categories', { timeout: 3500 });
    if (!data?.unavailable && Array.isArray(data?.categories) && data.categories.length > 0) {
      return { categories: sortLiveCategories(data.categories), unavailable: false };
    }
  } catch {
    /* Fall back to deriving categories from the 3-layer channel catalog */
  }
  const channels = await loadAllLiveChannels(forceRefresh);
  return { categories: deriveCategoriesFromChannels(channels), unavailable: false };
}

export const getChannelCategories = getLiveChannelCategories;

export async function getLiveEvents(params?: { sport?: string; status?: string; q?: string; limit?: number }): Promise<{ items: LiveEvent[]; total: number; unavailable?: boolean }> {
  const { data } = await api.get('/api/streaming/events', { params });
  return { items: Array.isArray(data?.items) ? data.items : [], total: Number(data?.total || 0), unavailable: Boolean(data?.unavailable) };
}

export async function getEventCategories(): Promise<{ categories: LiveCategory[]; unavailable?: boolean }> {
  const { data } = await api.get('/api/streaming/event-categories');
  return { categories: Array.isArray(data?.categories) ? data.categories : [], unavailable: Boolean(data?.unavailable) };
}

export interface ResolvedPlayerSource {
  mode: 'hls' | 'mp4' | 'proxy' | 'direct';
  streamUrl: string;
  proxyUrl: string;
  directUrl: string;
  subtitles: Array<{ label: string; lang: string; src: string }>;
  server: 'warezcdn';
}

export async function resolvePlayerSource(
  type: 'movie' | 'tv' | 'channel' | 'event',
  id: number | string,
  season?: number,
  episode?: number,
  liveUrl?: string,
): Promise<ResolvedPlayerSource> {
  const params: Record<string, string | number> =
    type === 'channel' || type === 'event'
      ? { type, url: liveUrl || '' }
      : { type, id };
  if (type === 'tv' && season !== undefined) params.season = season;
  if (type === 'tv' && episode !== undefined) params.episode = episode;
  const { data } = await api.get<ResolvedPlayerSource>('/api/streaming/resolve', { params, timeout: 5000 });
  return data;
}
