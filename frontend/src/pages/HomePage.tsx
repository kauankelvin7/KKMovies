import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, RotateCw, Film, Tv, Bookmark } from 'lucide-react';
import { HeroBanner } from '../components/HeroBanner';
import { ContentCarousel } from '../components/ContentCarousel';
import { CatalogCollections } from '../components/CatalogCollections';
import { CatalogSpotlight } from '../components/CatalogSpotlight';
import { ErrorMessage } from '../components/ui/ErrorBoundary';
import { useHomeMovies, type HomeSection } from '../hooks/useMovies';
import { useLibraryStore } from '../store/useLibraryStore';
import { prefetchRoute } from '../utils/routePrefetch';
import type { Movie } from '../types/movie';

const MIN_SHELF_CARDS = 8;

function LazyShelf({
  section,
  activated,
  onVisible,
  onFocusCapture,
  children,
}: {
  section: HomeSection;
  activated: boolean;
  onVisible: (section: HomeSection) => void;
  onFocusCapture?: () => void;
  children: (isActivated: boolean) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activated) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      onVisible(section);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          onVisible(section);
          observer.disconnect();
        }
      },
      { rootMargin: '420px 0px', threshold: 0.01 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [activated, onVisible, section]);

  return (
    <div ref={ref} onFocusCapture={onFocusCapture} style={activated ? undefined : { minHeight: 280 }}>
      {children(activated)}
    </div>
  );
}

function itemKey(item: Movie, defaultType: 'movie' | 'tv'): string {
  const media = item.media_type === 'tv' ? 'tv' : item.media_type === 'movie' ? 'movie' : defaultType;
  return `${media}-${item.id}`;
}

/**
 * Deduplicates titles across shelves while guaranteeing a minimum number of cards
 * per shelf (up to `items.length`) so no shelf looks sparse or empty.
 */
function deduplicateWithFloor(
  items: Movie[],
  seen: Set<string>,
  defaultType: 'movie' | 'tv',
  minCards = MIN_SHELF_CARDS,
): Movie[] {
  const out: Movie[] = [];
  const inRow = new Set<string>();
  const deferred: Movie[] = [];

  for (const item of items) {
    const key = itemKey(item, defaultType);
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
    const key = itemKey(item, defaultType);
    if (inRow.has(key)) continue;
    inRow.add(key);
    out.push(item);
  }

  return out;
}

export default function HomePage() {
  useEffect(() => {
    document.title = 'KKMovies — Seu cinema, do seu jeito';
  }, []);

  const data = useHomeMovies();
  const history = useLibraryStore((s) => s.history);
  const [activatedSections, setActivatedSections] = useState<Partial<Record<HomeSection, boolean>>>({});

  const activateSections = useCallback(
    (...sections: HomeSection[]) => {
      setActivatedSections((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const section of sections) {
          if (!next[section]) {
            next[section] = true;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      for (const section of sections) {
        data.loadSection(section);
      }
    },
    [data],
  );

  const handleShelfVisible = useCallback(
    (section: HomeSection) => {
      activateSections(section);
    },
    [activateSections],
  );

  const recent = useMemo<Movie[]>(
    () =>
      history.slice(0, 12).map((item) => ({
        id: item.id,
        title: item.title,
        overview: '',
        poster_path: item.posterPath,
        backdrop_path: item.backdropPath ?? item.posterPath,
        release_date: '',
        vote_average: 0,
        vote_count: 0,
        popularity: 0,
        adult: false,
        original_language: '',
        media_type: item.type,
        season: item.season,
        episode: item.episode,
      })),
    [history],
  );

  const featured = data.trending.length
    ? data.trending
    : data.popular.length
      ? data.popular
      : data.series;

  const shelves = useMemo(() => {
    const seenMovies = new Set<string>();
    const trendingTop10 = deduplicateWithFloor(data.trending.slice(0, 10), seenMovies, 'movie', 10);
    const popular = deduplicateWithFloor(data.popular, seenMovies, 'movie');
    const nowPlaying = deduplicateWithFloor(data.nowPlaying, seenMovies, 'movie');
    const topRated = deduplicateWithFloor(data.topRated, seenMovies, 'movie');
    const actionMovies = deduplicateWithFloor(data.actionMovies, seenMovies, 'movie');
    const comedyMovies = deduplicateWithFloor(data.comedyMovies, seenMovies, 'movie');

    const seenSeries = new Set<string>();
    const trendingSeriesTop10 = deduplicateWithFloor(data.trendingSeries.slice(0, 10), seenSeries, 'tv', 10);
    const series = deduplicateWithFloor(data.series, seenSeries, 'tv');

    return {
      trendingTop10,
      popular,
      nowPlaying,
      topRated,
      actionMovies,
      comedyMovies,
      trendingSeriesTop10,
      series,
    };
  }, [
    data.trending,
    data.popular,
    data.nowPlaying,
    data.topRated,
    data.actionMovies,
    data.comedyMovies,
    data.trendingSeries,
    data.series,
  ]);

  if (
    data.error &&
    !data.loading &&
    ![...featured, ...data.topRated, ...data.nowPlaying, ...data.actionMovies, ...data.comedyMovies].length
  ) {
    return (
      <main>
        <ErrorMessage message={data.error} onRetry={data.refetch} />
      </main>
    );
  }

  return (
    <main className="home-page">
      <HeroBanner movies={featured} loading={data.loading} />

      <div className="home-discovery section-container" data-tv-row="home-discovery">
        <span>Explore o catálogo</span>
        <div>
          <Link to="/filmes" onMouseEnter={() => prefetchRoute('/filmes')} onFocus={() => prefetchRoute('/filmes')}>
            <Film size={16} /> Filmes <ArrowUpRight size={14} />
          </Link>
          <Link to="/series" onMouseEnter={() => prefetchRoute('/series')} onFocus={() => prefetchRoute('/series')}>
            <Tv size={16} /> Séries <ArrowUpRight size={14} />
          </Link>
          <Link to="/minha-lista" onMouseEnter={() => prefetchRoute('/minha-lista')} onFocus={() => prefetchRoute('/minha-lista')}>
            <Bookmark size={16} /> Minha lista <ArrowUpRight size={14} />
          </Link>
        </div>
      </div>

      {data.error && (
        <div className="section-container">
          <div className="catalog-notice" role="status">
            <span>{data.error} As outras seleções continuam disponíveis.</span>
            <button onClick={data.refetch} disabled={data.loading}>
              <RotateCw size={15} /> Tentar novamente
            </button>
          </div>
        </div>
      )}

      <div className="home-shelves">
        {recent.length > 0 && (
          <ContentCarousel
            title="Continuar assistindo"
            description="Retome de onde parou"
            movies={recent}
            landscape
            viewAllLink="/minha-lista?tab=history"
          />
        )}
        <div onFocusCapture={() => activateSections('series')}>
          <ContentCarousel
            title="O cinema do momento"
            description="Uma seleção dos filmes populares no catálogo"
            movies={shelves.popular}
            loading={data.pending.includes('popular')}
            viewAllLink="/filmes"
          />
        </div>
        <div onFocusCapture={() => activateSections('series', 'nowPlaying')}>
          <ContentCarousel
            title="Filmes em alta"
            description="Os dez destaques da semana"
            movies={shelves.trendingTop10}
            ranked
            loading={data.pending.includes('trending')}
            viewAllLink="/top10"
          />
        </div>
        <LazyShelf
          section="series"
          activated={Boolean(activatedSections.series)}
          onVisible={handleShelfVisible}
          onFocusCapture={() => activateSections('nowPlaying', 'topRated')}
        >
          {(activated) => (
            <ContentCarousel
              title="Uma série para começar"
              movies={shelves.series}
              loading={!activated || data.pending.includes('series')}
              viewAllLink="/series"
            />
          )}
        </LazyShelf>
        <div onFocusCapture={() => activateSections('nowPlaying', 'topRated', 'trendingSeries')}>
          <CatalogCollections />
        </div>
        <LazyShelf
          section="nowPlaying"
          activated={Boolean(activatedSections.nowPlaying)}
          onVisible={handleShelfVisible}
          onFocusCapture={() => activateSections('topRated', 'trendingSeries')}
        >
          {(activated) => (
            <ContentCarousel
              title="Na temporada de lançamentos"
              movies={shelves.nowPlaying}
              loading={!activated || data.pending.includes('nowPlaying')}
              viewAllLink="/filmes"
            />
          )}
        </LazyShelf>
        <LazyShelf
          section="topRated"
          activated={Boolean(activatedSections.topRated)}
          onVisible={handleShelfVisible}
          onFocusCapture={() => activateSections('trendingSeries', 'actionMovies')}
        >
          {() => (
            <CatalogSpotlight
              movie={data.topRated.find((item) => item.backdrop_path && item.overview)}
              label="Histórias que ficam"
            />
          )}
        </LazyShelf>
        <LazyShelf
          section="trendingSeries"
          activated={Boolean(activatedSections.trendingSeries)}
          onVisible={handleShelfVisible}
          onFocusCapture={() => activateSections('topRated', 'actionMovies')}
        >
          {(activated) => (
            <ContentCarousel
              title="Séries em alta"
              description="Dez séries que estão em evidência"
              movies={shelves.trendingSeriesTop10}
              ranked
              loading={!activated || data.pending.includes('trendingSeries')}
              viewAllLink="/series"
            />
          )}
        </LazyShelf>
        <LazyShelf
          section="topRated"
          activated={Boolean(activatedSections.topRated)}
          onVisible={handleShelfVisible}
          onFocusCapture={() => activateSections('actionMovies', 'comedyMovies')}
        >
          {(activated) => (
            <ContentCarousel
              title="Bem avaliados pelo público"
              movies={shelves.topRated}
              loading={!activated || data.pending.includes('topRated')}
              viewAllLink="/explorar?rating=8&sort=vote_average.desc"
            />
          )}
        </LazyShelf>
        <LazyShelf
          section="actionMovies"
          activated={Boolean(activatedSections.actionMovies)}
          onVisible={handleShelfVisible}
          onFocusCapture={() => activateSections('comedyMovies')}
        >
          {(activated) => (
            <ContentCarousel
              title="Uma dose de adrenalina"
              movies={shelves.actionMovies}
              loading={!activated || data.pending.includes('actionMovies')}
              viewAllLink="/explorar?genre=28"
            />
          )}
        </LazyShelf>
        <LazyShelf
          section="comedyMovies"
          activated={Boolean(activatedSections.comedyMovies)}
          onVisible={handleShelfVisible}
        >
          {(activated) => (
            <ContentCarousel
              title="Para deixar o dia mais leve"
              movies={shelves.comedyMovies}
              loading={!activated || data.pending.includes('comedyMovies')}
              viewAllLink="/explorar?genre=35"
            />
          )}
        </LazyShelf>
      </div>
    </main>
  );
}
