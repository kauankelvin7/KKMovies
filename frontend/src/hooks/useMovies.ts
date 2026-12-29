import { useState, useEffect, useCallback, useRef } from 'react';
import type { Movie } from '../types/movie';
import * as movieService from '../services/movieService';
const loaders = {
  trending: () => movieService.getTrending(),
  popular: () => movieService.getPopular(),
  series: () => movieService.getPopularSeries(),
  trendingSeries: () => movieService.getTrendingSeries(),
  nowPlaying: () => movieService.getNowPlaying(),
  topRated: () => movieService.getTopRated(),
  actionMovies: () => movieService.getMoviesByGenre(28),
  comedyMovies: () => movieService.getMoviesByGenre(35),
};
export type HomeSection = keyof typeof loaders;
const INITIAL_SECTIONS: HomeSection[] = ['trending', 'popular'];
const empty: Record<HomeSection, Movie[]> = {
  trending: [],
  popular: [],
  series: [],
  trendingSeries: [],
  nowPlaying: [],
  topRated: [],
  actionMovies: [],
  comedyMovies: [],
};

export function useHomeMovies() {
  const [data, setData] = useState(empty);
  const [pending, setPending] = useState<HomeSection[]>(INITIAL_SECTIONS);
  const [error, setError] = useState<string | null>(null);
  const [availabilityFiltered, setAvailabilityFiltered] = useState(true);
  const generation = useRef(0);
  const requested = useRef<Set<HomeSection>>(new Set(INITIAL_SECTIONS));
  const failedRef = useRef<Set<HomeSection>>(new Set());

  const runSection = useCallback(async (key: HomeSection, gen: number) => {
    setPending((previous) => (previous.includes(key) ? previous : [...previous, key]));
    try {
      const response = await loaders[key]();
      const items: Movie[] = Array.isArray(response) ? response : response.results || [];
      if (gen === generation.current) {
        failedRef.current.delete(key);
        setData((previous) => ({ ...previous, [key]: items }));
        if (!Array.isArray(response) && response?.availability_filtered === false) {
          setAvailabilityFiltered(false);
        }
        if (failedRef.current.size === 0) setError(null);
      }
      return items;
    } catch {
      if (gen === generation.current) {
        failedRef.current.add(key);
        const allRequestedFailed = failedRef.current.size >= requested.current.size;
        setError(
          allRequestedFailed
            ? 'Não conseguimos atualizar o catálogo agora.'
            : 'Algumas seleções não puderam ser atualizadas.',
        );
      }
      return null;
    } finally {
      if (gen === generation.current) {
        setPending((previous) => previous.filter((item) => item !== key));
      }
    }
  }, []);

  const loadSection = useCallback(
    (key: HomeSection) => {
      if (requested.current.has(key)) return;
      requested.current.add(key);
      void runSection(key, generation.current);
    },
    [runSection],
  );

  const fetchAll = useCallback(async () => {
    const current = ++generation.current;
    const targets = Array.from(requested.current);
    failedRef.current.clear();
    setPending(targets);
    setError(null);
    setAvailabilityFiltered(true);
    await Promise.allSettled(targets.map((key) => runSection(key, current)));
  }, [runSection]);

  useEffect(() => {
    const gen = generation;
    void fetchAll();
    return () => {
      gen.current++;
    };
  }, [fetchAll]);

  return {
    ...data,
    loading: pending.some((k) => INITIAL_SECTIONS.includes(k)),
    pending,
    error,
    availabilityFiltered,
    loadSection,
    refetch: fetchAll,
  };
}

export function useMovieSearch(query: string, page = 1, type: 'all' | 'movie' | 'tv' = 'all', retry = 0) {
  const [movies, setMovies] = useState<Movie[]>([]);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!query.trim()) {
      setMovies([]); setLoading(false); setError(null); setTotalPages(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    const request = type === 'movie' ? movieService.searchMovies(query, page) : type === 'tv' ? movieService.searchSeries(query, page) : movieService.searchMulti(query, page);
    request.then((res) => {
      if (cancelled) return;
      const results = Array.isArray(res) ? res : res.results || [];
      setMovies(results);
      setTotalPages(res.total_pages || 1);
      setLoading(false);
    }).catch((err) => {
      if (cancelled) return;
      setError(err.message || 'Erro na busca');
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [query, page, type, retry]);

  return { movies, totalPages, loading, error };
}
