/* KKMovies — Helper Utilities */

import type { Movie } from '../types/movie';

type TitledMedia = Partial<Pick<Movie, 'title' | 'name' | 'original_title' | 'original_name'>>;

/** Best available display title for a movie or series. */
export function getMovieTitle(m: TitledMedia | null | undefined): string {
  const candidates = [m?.title, m?.name, m?.original_title, m?.original_name];
  for (const raw of candidates) {
    const cleaned = typeof raw === 'string' ? raw.trim() : '';
    if (cleaned && cleaned !== 'Sem título') return cleaned;
  }
  return 'Sem título';
}

export function formatRuntime(minutes: number | undefined): string {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}min`;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

export function getYear(dateStr: string | undefined): string {
  if (!dateStr) return '';
  return dateStr.split('-')[0] || '';
}

export function formatRating(vote: number): string {
  return vote.toFixed(1);
}

export function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toString();
}

export function timeAgo(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'agora';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}min atrás`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h atrás`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d atrás`;
  return `${Math.floor(days / 7)}sem atrás`;
}

export function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function isNewRelease(dateStr: string | undefined): boolean {
  if (!dateStr) return false;
  const releaseDate = new Date(dateStr);
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  return releaseDate >= weekAgo && releaseDate <= new Date();
}

export function truncateText(text: string, maxLength: number): string {
  const normalized = text.trim();
  if (normalized.length <= maxLength) return normalized;
  const slice = normalized.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(' ');
  const safe = lastSpace > Math.floor(maxLength * 0.4) ? slice.slice(0, lastSpace) : slice;
  return safe.replace(/[\s,.;:!?-]+$/, '') + '…';
}

export type BrazilCertificationCode = 'L' | '10' | '12' | '14' | '16' | '18';

export interface BrazilCertification {
  code: BrazilCertificationCode;
  label: string;
  ariaLabel: string;
}

const BR_CERT_MAP: Record<string, BrazilCertification> = {
  L: { code: 'L', label: 'L', ariaLabel: 'Classificação indicativa: Livre' },
  AL: { code: 'L', label: 'L', ariaLabel: 'Classificação indicativa: Livre' },
  LIVRE: { code: 'L', label: 'L', ariaLabel: 'Classificação indicativa: Livre' },
  '0': { code: 'L', label: 'L', ariaLabel: 'Classificação indicativa: Livre' },
  '10': { code: '10', label: '10', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 10 anos' },
  '10+': { code: '10', label: '10', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 10 anos' },
  A10: { code: '10', label: '10', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 10 anos' },
  '12': { code: '12', label: '12', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 12 anos' },
  '12+': { code: '12', label: '12', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 12 anos' },
  A12: { code: '12', label: '12', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 12 anos' },
  '14': { code: '14', label: '14', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 14 anos' },
  '14+': { code: '14', label: '14', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 14 anos' },
  A14: { code: '14', label: '14', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 14 anos' },
  '16': { code: '16', label: '16', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 16 anos' },
  '16+': { code: '16', label: '16', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 16 anos' },
  A16: { code: '16', label: '16', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 16 anos' },
  '18': { code: '18', label: '18', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 18 anos' },
  '18+': { code: '18', label: '18', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 18 anos' },
  A18: { code: '18', label: '18', ariaLabel: 'Classificação indicativa: Não recomendado para menores de 18 anos' },
};

function normalizeBrazilCertification(raw: string | null | undefined): BrazilCertification | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toUpperCase().replace(/\s+/g, '');
  return BR_CERT_MAP[key] ?? null;
}

/**
 * Extracts the official Brazilian (ClassInd) rating from TMDB `release_dates` (movies)
 * or `content_ratings` (series). Returns `null` when unavailable — never invents a rating.
 */
export function getBrazilCertification(
  media: Pick<Movie, 'release_dates' | 'content_ratings'> | null | undefined,
): BrazilCertification | null {
  if (!media) return null;

  const releaseResults = media.release_dates?.results;
  if (Array.isArray(releaseResults)) {
    const br = releaseResults.find((entry) => entry.iso_3166_1?.toUpperCase() === 'BR');
    const entries = br?.release_dates ?? [];
    // Prefer theatrical (3) or digital (4) releases, then any valid BR certification
    const priorityOrder = [3, 4, 2, 5, 6, 1];
    const sorted = [...entries].sort((a, b) => {
      const ia = priorityOrder.indexOf(a.type ?? 99);
      const ib = priorityOrder.indexOf(b.type ?? 99);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    for (const item of sorted) {
      const cert = normalizeBrazilCertification(item.certification);
      if (cert) return cert;
    }
  }

  const ratingResults = media.content_ratings?.results;
  if (Array.isArray(ratingResults)) {
    const br = ratingResults.find((entry) => entry.iso_3166_1?.toUpperCase() === 'BR');
    const cert = normalizeBrazilCertification(br?.rating);
    if (cert) return cert;
  }

  return null;
}

export const DEFAULT_MIN_SHELF_CARDS = 8;

function mediaItemKey(item: Pick<Movie, 'id' | 'media_type'>, defaultType: 'movie' | 'tv'): string {
  const media = item.media_type === 'tv' ? 'tv' : item.media_type === 'movie' ? 'movie' : defaultType;
  return `${media}-${item.id}`;
}

/**
 * Deduplicates titles across shelves while guaranteeing a minimum number of cards
 * per shelf (up to `items.length`) so no shelf looks sparse or empty.
 */
export function deduplicateWithFloor<T extends Pick<Movie, 'id' | 'media_type'>>(
  items: T[],
  seen: Set<string>,
  defaultType: 'movie' | 'tv',
  minCards = DEFAULT_MIN_SHELF_CARDS,
): T[] {
  const out: T[] = [];
  const inRow = new Set<string>();
  const deferred: T[] = [];

  for (const item of items) {
    const key = mediaItemKey(item, defaultType);
    if (inRow.has(key)) continue;
    if (seen.has(key)) {
      deferred.push(item);
      continue;
    }
    seen.add(key);
    inRow.add(key);
    out.push(item);
  }

  const floor = Math.min(minCards, items.length);
  for (const item of deferred) {
    if (out.length >= floor) break;
    const key = mediaItemKey(item, defaultType);
    if (inRow.has(key)) continue;
    inRow.add(key);
    out.push(item);
  }

  return out;
}

const GENRE_PT_BR_MAP: Record<string, string> = {
  'action': 'Ação',
  'adventure': 'Aventura',
  'action & adventure': 'Ação e Aventura',
  'animation': 'Animação',
  'comedy': 'Comédia',
  'crime': 'Crime',
  'documentary': 'Documentário',
  'drama': 'Drama',
  'family': 'Família',
  'fantasy': 'Fantasia',
  'history': 'História',
  'horror': 'Terror',
  'kids': 'Infantil',
  'music': 'Música',
  'mystery': 'Mistério',
  'news': 'Notícias',
  'reality': 'Reality Show',
  'romance': 'Romance',
  'sci-fi & fantasy': 'Ficção Científica e Fantasia',
  'science fiction': 'Ficção Científica',
  'soap': 'Novela',
  'talk': 'Talk Show',
  'thriller': 'Suspense',
  'tv movie': 'Cinema TV',
  'war': 'Guerra',
  'war & politics': 'Guerra e Política',
  'western': 'Faroeste',
};

/** Ensures TMDB genre labels are consistently displayed in PT-BR without leaking English terms. */
export function translateGenreName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return trimmed;
  return GENRE_PT_BR_MAP[trimmed.toLowerCase()] ?? trimmed;
}
