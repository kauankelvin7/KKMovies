/* KKMovies — Centralized Storage Service
   Single source of truth for localStorage persistence.
   Zero external imports so it can be unit-tested in isolation.
   try/catch everywhere — silent fallback if storage is full or blocked.

   Keys:
   kkm_watchlist       → Array<WatchlistItem>
   kkm_history         → Array<HistoryItem> (max 50)
   kkm_progress_{id}   → ProgressEntry
   kkm_search_history  → Array<string> (max 6)
   kkm_preferences     → UserPreferences
*/

/* ---- Types ---- */

export interface WatchlistItem {
  status?: 'planned' | 'watching' | 'watched';
  id: number;
  type: 'movie' | 'tv';
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  voteAverage?: number;
  releaseDate?: string;
  addedAt: number;
}

export interface HistoryItem {
  id: number;
  type: 'movie' | 'tv';
  title: string;
  posterPath: string | null;
  backdropPath?: string | null;
  season?: number;
  episode?: number;
  episodeName?: string;
  watchedAt: number;
}

export interface ProgressEntry {
  position: number;   // seconds
  duration: number;   // seconds
  season?: number;
  episode?: number;
  updatedAt: number;
}

export interface UserPreferences {
  volume: number;       // 0-1
  quality: string;      // 'auto' | '1080p' | '720p' | '480p'
  autoplay: boolean;
  subtitles: boolean;
}

/* ---- Keys ---- */

const KEYS = {
  watchlist: 'kkm_watchlist',
  history: 'kkm_history',
  progress: (id: string | number, season?: number, episode?: number) =>
    season !== undefined && episode !== undefined
      ? `kkm_progress_${id}_${season}_${episode}`
      : `kkm_progress_${id}`,
  searchHistory: 'kkm_search_history',
  preferences: 'kkm_preferences',
} as const;

/* ---- Helpers ---- */

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new Event('kkm-storage'));
  } catch {
    // Storage full or blocked — silently skip
  }
}

function remove(key: string): void {
  try {
    localStorage.removeItem(key);
    window.dispatchEvent(new Event('kkm-storage'));
  } catch { /* ignore */ }
}

/* ============================================================
   WATCHLIST
   ============================================================ */

export const watchlistService = {
  getAll(): WatchlistItem[] {
    const saved = read<WatchlistItem[]>(KEYS.watchlist);
    if (Array.isArray(saved)) return saved;
    const legacy = read<Array<{ movieId: number; title: string; posterPath: string | null; backdropPath: string | null; addedAt: number }>>('kauanflix_my_list');
    if (!Array.isArray(legacy)) return [];
    const migrated = legacy.filter(item => Number.isSafeInteger(item.movieId)).map(item => ({ ...item, id: item.movieId, type: 'movie' as const }));
    write(KEYS.watchlist, migrated);
    return migrated;
  },

  isInList(id: number, type: 'movie' | 'tv' = 'movie'): boolean {
    return this.getAll().some((item) => item.id === id && item.type === type);
  },

  add(item: Omit<WatchlistItem, 'addedAt'>): void {
    const current = this.getAll().filter((i) => i.id !== item.id || i.type !== item.type);
    write(KEYS.watchlist, [{ ...item, addedAt: Date.now() }, ...current]);
  },

  remove(id: number, type: 'movie' | 'tv' = 'movie'): void {
    write(KEYS.watchlist, this.getAll().filter((i) => i.id !== id || i.type !== type));
  },

  toggle(item: Omit<WatchlistItem, 'addedAt'>): boolean {
    if (this.isInList(item.id, item.type)) {
      this.remove(item.id, item.type);
      return false;
    } else {
      this.add(item);
      return true;
    }
  },

  setStatus(id: number, type: 'movie' | 'tv', status: 'planned' | 'watching' | 'watched'): void {
    if (!['planned', 'watching', 'watched'].includes(status)) return;
    write(KEYS.watchlist, this.getAll().map(item => item.id === id && item.type === type ? { ...item, status } : item));
  },

  clear(): void {
    write(KEYS.watchlist, []);
  },
};

/* ============================================================
   WATCH HISTORY
   ============================================================ */

const MAX_HISTORY = 50;

function migrateLegacyHistory(): HistoryItem[] {
  const migrated: HistoryItem[] = [];
  const legacyV1 = read<Array<{
    movieId: number;
    title: string;
    posterPath: string | null;
    backdropPath?: string | null;
    lastWatched?: number;
    media_type?: 'movie' | 'tv';
    currentTime?: number;
    duration?: number;
    episodeInfo?: { season: number; episode: number; name?: string };
  }>>('kauanflix_watch_history');

  if (Array.isArray(legacyV1)) {
    for (const item of legacyV1) {
      if (!Number.isSafeInteger(item.movieId)) continue;
      const type = item.media_type === 'tv' || item.episodeInfo ? 'tv' : 'movie';
      migrated.push({
        id: item.movieId,
        type,
        title: item.title || 'Sem título',
        posterPath: item.posterPath ?? null,
        backdropPath: item.backdropPath ?? null,
        season: item.episodeInfo?.season,
        episode: item.episodeInfo?.episode,
        episodeName: item.episodeInfo?.name,
        watchedAt: item.lastWatched || Date.now(),
      });
      if (item.currentTime && item.duration) {
        progressService.save(
          item.movieId,
          {
            position: item.currentTime,
            duration: item.duration,
            season: item.episodeInfo?.season,
            episode: item.episodeInfo?.episode,
          },
          item.episodeInfo?.season,
          item.episodeInfo?.episode,
        );
      }
    }
  }

  if (migrated.length > 0) {
    write(KEYS.history, migrated.slice(0, MAX_HISTORY));
  }
  return migrated.slice(0, MAX_HISTORY);
}

const EPISODE_SUFFIX = /\s+[ST]\d{1,2}E\d{1,2}$/i;

/** Strips legacy "S01E01" suffixes from titles; rewrites storage only when something changed. */
function normalizeHistoryTitles(items: HistoryItem[]): HistoryItem[] {
  let changed = false;
  const normalized = items.map((item) => {
    if (!item || typeof item.title !== 'string') return item;
    const title = item.title.replace(EPISODE_SUFFIX, '').trim();
    if (title === item.title) return item;
    changed = true;
    return { ...item, title };
  });
  if (changed) write(KEYS.history, normalized);
  return normalized;
}

export const historyService = {
  getAll(): HistoryItem[] {
    const saved = read<HistoryItem[]>(KEYS.history);
    if (Array.isArray(saved)) return normalizeHistoryTitles(saved);
    return normalizeHistoryTitles(migrateLegacyHistory());
  },

  add(item: Omit<HistoryItem, 'watchedAt'>): void {
    const existing = this.getAll().find((i) => i.id === item.id && i.type === item.type);
    const merged: HistoryItem = {
      ...existing,
      ...item,
      backdropPath: item.backdropPath ?? existing?.backdropPath ?? null,
      watchedAt: Date.now(),
    };
    const current = this.getAll().filter((i) => i.id !== item.id || i.type !== item.type);
    const updated = [merged, ...current].slice(0, MAX_HISTORY);
    write(KEYS.history, updated);
  },

  getLast(): HistoryItem | null {
    return this.getAll()[0] ?? null;
  },

  getRecent(n = 10): HistoryItem[] {
    return this.getAll().slice(0, n);
  },

  getLastEpisode(seriesId: number): { season: number; episode: number; name?: string } | null {
    const entry = this.getAll().find((i) => i.id === seriesId && i.type === 'tv');
    if (entry && entry.season !== undefined && entry.episode !== undefined) {
      return { season: entry.season, episode: entry.episode, name: entry.episodeName };
    }
    const baseProgress = progressService.get(seriesId);
    if (baseProgress && baseProgress.season !== undefined && baseProgress.episode !== undefined) {
      return { season: baseProgress.season, episode: baseProgress.episode };
    }
    return null;
  },

  remove(id: number, type: 'movie' | 'tv'): void {
    write(KEYS.history, this.getAll().filter(item => item.id !== id || item.type !== type));
  },

  clear(): void {
    write(KEYS.history, []);
  },
};

/* ============================================================
   WATCH PROGRESS
   ============================================================ */

export const progressService = {
  get(id: number | string, season?: number, episode?: number): ProgressEntry | null {
    return read<ProgressEntry>(KEYS.progress(id, season, episode));
  },

  save(id: number | string, entry: Omit<ProgressEntry, 'updatedAt'>, season?: number, episode?: number): void {
    const payload: ProgressEntry = { ...entry, season, episode, updatedAt: Date.now() };
    write(KEYS.progress(id, season, episode), payload);
    // Also store latest episode pointer on series base key so Home/Banner cards can show real progress
    if (season !== undefined && episode !== undefined) {
      write(KEYS.progress(id), payload);
    }
  },

  remove(id: number | string, season?: number, episode?: number): void {
    remove(KEYS.progress(id, season, episode));
  },

  /** Returns percentage (0-100) of progress */
  getPercentage(id: number | string, season?: number, episode?: number): number {
    const p = this.get(id, season, episode) ?? (season !== undefined ? null : this.get(id));
    if (!p || !p.duration || p.duration <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round((p.position / p.duration) * 100)));
  },
};

/* ============================================================
   SEARCH HISTORY
   ============================================================ */

const MAX_SEARCHES = 6;

export const searchHistoryService = {
  getAll(): string[] {
    return read<string[]>(KEYS.searchHistory) ?? [];
  },

  add(term: string): void {
    const trimmed = term.trim();
    if (!trimmed) return;
    const current = this.getAll().filter((t) => t !== trimmed);
    write(KEYS.searchHistory, [trimmed, ...current].slice(0, MAX_SEARCHES));
  },

  remove(term: string): void {
    write(KEYS.searchHistory, this.getAll().filter((t) => t !== term));
  },

  clear(): void {
    remove(KEYS.searchHistory);
  },
};

/* ============================================================
   USER PREFERENCES
   ============================================================ */

const DEFAULT_PREFS: UserPreferences = {
  volume: 1,
  quality: 'auto',
  autoplay: true,
  subtitles: false,
};

export const preferencesService = {
  get(): UserPreferences {
    return { ...DEFAULT_PREFS, ...(read<Partial<UserPreferences>>(KEYS.preferences) ?? {}) };
  },

  save(prefs: Partial<UserPreferences>): void {
    write(KEYS.preferences, { ...this.get(), ...prefs });
  },
};
