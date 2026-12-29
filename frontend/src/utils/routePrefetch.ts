/* KKMovies — Route chunk prefetch registry
   Preloads lazy page chunks on link hover/focus (deduplicated). */

export const routeLoaders = {
  home: () => import('../pages/HomePage'),
  filmes: () => import('../pages/FilmesPage'),
  series: () => import('../pages/SeriesPage'),
  seriesDetail: () => import('../pages/SeriesDetailPage'),
  movieDetail: () => import('../pages/MovieDetailsPage'),
  buscar: () => import('../pages/SearchPage'),
  explorar: () => import('../pages/CatalogPage'),
  minhaLista: () => import('../pages/MyListPage'),
  top10: () => import('../pages/Top10Page'),
  canais: () => import('../pages/LiveTVPage'),
} as const;

type RouteKey = keyof typeof routeLoaders;

const prefetched = new Set<RouteKey>();

function matchRouteKey(path: string): RouteKey | null {
  const clean = path.split('?')[0].split('#')[0];
  if (clean === '/' || clean === '') return 'home';
  if (clean === '/filmes') return 'filmes';
  if (clean === '/series') return 'series';
  if (clean.startsWith('/series/') || clean.startsWith('/serie/')) return 'seriesDetail';
  if (clean.startsWith('/filme/')) return 'movieDetail';
  if (clean === '/buscar') return 'buscar';
  if (clean === '/explorar') return 'explorar';
  if (clean === '/minha-lista') return 'minhaLista';
  if (clean === '/top10') return 'top10';
  if (clean === '/canais') return 'canais';
  return null;
}

export function prefetchRoute(path: string): void {
  const key = matchRouteKey(path);
  if (!key || prefetched.has(key)) return;
  prefetched.add(key);
  void routeLoaders[key]().catch(() => {
    prefetched.delete(key);
  });
}

let hlsPrefetched = false;

/** Silently prefetches the lazy hls.js chunk ahead of first play without precaching it in the SW. */
export function prefetchHls(): void {
  if (hlsPrefetched) return;
  hlsPrefetched = true;
  void import('hls.js').catch(() => {
    hlsPrefetched = false;
  });
}

/**
 * Schedules a low-priority task during browser idle time with a safe setTimeout
 * fallback for Safari/iOS and Smart TV browsers that lack requestIdleCallback.
 */
export function scheduleIdle(task: () => void, timeoutMs = 1500, fallbackDelayMs = 600): () => void {
  if (
    typeof window !== 'undefined' &&
    typeof window.requestIdleCallback === 'function' &&
    typeof window.cancelIdleCallback === 'function'
  ) {
    const id = window.requestIdleCallback(() => task(), { timeout: timeoutMs });
    return () => window.cancelIdleCallback(id);
  }
  const timer = setTimeout(task, fallbackDelayMs);
  return () => clearTimeout(timer);
}
