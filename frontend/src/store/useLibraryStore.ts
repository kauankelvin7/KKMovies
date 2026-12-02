/* KKMovies — Unified Library Store (Zustand + localStorage single source of truth)
   Keeps Home, Details, MyList and Player perfectly synchronized. */
import { create } from 'zustand';
import {
  watchlistService,
  historyService,
  progressService,
  type WatchlistItem,
  type HistoryItem,
  type ProgressEntry,
} from '../services/storageService';

interface LibraryState {
  watchlist: WatchlistItem[];
  history: HistoryItem[];
  revision: number;

  syncFromStorage: () => void;

  /* Watchlist actions */
  isInWatchlist: (id: number, type?: 'movie' | 'tv') => boolean;
  toggleWatchlist: (item: Omit<WatchlistItem, 'addedAt'>) => boolean;
  removeFromWatchlist: (id: number, type?: 'movie' | 'tv') => void;
  setWatchlistStatus: (id: number, type: 'movie' | 'tv', status: 'planned' | 'watching' | 'watched') => void;

  /* History & Progress actions */
  recordWatch: (item: Omit<HistoryItem, 'watchedAt'>) => void;
  removeHistory: (id: number, type: 'movie' | 'tv') => void;
  saveProgress: (
    id: number,
    position: number,
    duration: number,
    options?: {
      type?: 'movie' | 'tv';
      title?: string;
      posterPath?: string | null;
      backdropPath?: string | null;
      season?: number;
      episode?: number;
      episodeName?: string;
    },
  ) => void;
  getProgress: (id: number, season?: number, episode?: number) => ProgressEntry | null;
  getProgressPercentage: (id: number, season?: number, episode?: number) => number;
  getLastEpisode: (seriesId: number) => { season: number; episode: number; name?: string } | null;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  watchlist: watchlistService.getAll(),
  history: historyService.getAll(),
  revision: 0,

  syncFromStorage: () =>
    set((state) => ({
      watchlist: watchlistService.getAll(),
      history: historyService.getAll(),
      revision: state.revision + 1,
    })),

  isInWatchlist: (id, type = 'movie') =>
    get().watchlist.some((item) => item.id === id && item.type === type),

  toggleWatchlist: (item) => {
    const added = watchlistService.toggle(item);
    set((state) => ({
      watchlist: watchlistService.getAll(),
      revision: state.revision + 1,
    }));
    return added;
  },

  removeFromWatchlist: (id, type = 'movie') => {
    watchlistService.remove(id, type);
    set((state) => ({
      watchlist: watchlistService.getAll(),
      revision: state.revision + 1,
    }));
  },

  setWatchlistStatus: (id, type, status) => {
    watchlistService.setStatus(id, type, status);
    set((state) => ({
      watchlist: watchlistService.getAll(),
      revision: state.revision + 1,
    }));
  },

  recordWatch: (item) => {
    historyService.add(item);
    set((state) => ({
      history: historyService.getAll(),
      revision: state.revision + 1,
    }));
  },

  removeHistory: (id, type) => {
    historyService.remove(id, type);
    set((state) => ({
      history: historyService.getAll(),
      revision: state.revision + 1,
    }));
  },

  saveProgress: (id, position, duration, options) => {
    if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return;
    progressService.save(id, { position, duration }, options?.season, options?.episode);
    if (options?.title) {
      historyService.add({
        id,
        type: options.type ?? (options.season !== undefined ? 'tv' : 'movie'),
        title: options.title,
        posterPath: options.posterPath ?? null,
        backdropPath: options.backdropPath ?? null,
        season: options.season,
        episode: options.episode,
        episodeName: options.episodeName,
      });
    }
    set((state) => ({
      history: historyService.getAll(),
      revision: state.revision + 1,
    }));
  },

  getProgress: (id, season, episode) => progressService.get(id, season, episode),
  getProgressPercentage: (id, season, episode) => progressService.getPercentage(id, season, episode),
  getLastEpisode: (seriesId) => historyService.getLastEpisode(seriesId),
}));

if (typeof window !== 'undefined') {
  const onSync = () => useLibraryStore.getState().syncFromStorage();
  window.addEventListener('storage', onSync);
  window.addEventListener('kkm-storage', onSync);
}
