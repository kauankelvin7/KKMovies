import { useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, RotateCw, Film, Tv, Bookmark, Info } from 'lucide-react';
import { HeroBanner } from '../components/HeroBanner';
import { ContentCarousel } from '../components/ContentCarousel';
import { CatalogCollections } from '../components/CatalogCollections';
import { CatalogSpotlight } from '../components/CatalogSpotlight';
import { ErrorMessage } from '../components/ui/ErrorBoundary';
import { useHomeMovies } from '../hooks/useMovies';
import { useLibraryStore } from '../store/useLibraryStore';
import type { Movie } from '../types/movie';

export default function HomePage() {
  useEffect(() => {
    document.title = 'KKMovies — Seu cinema, do seu jeito';
  }, []);

  const data = useHomeMovies();
  const history = useLibraryStore((s) => s.history);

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

  const unique = (items: Movie[]) =>
    items.filter(
      (item, index, all) =>
        all.findIndex((other) => other.id === item.id && other.media_type === item.media_type) === index,
    );

  const popular = data.popular.filter(
    (item) => !data.trending.slice(0, 10).some((other) => item.id === other.id && item.media_type === other.media_type),
  );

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
          <Link to="/filmes">
            <Film size={16} /> Filmes <ArrowUpRight size={14} />
          </Link>
          <Link to="/series">
            <Tv size={16} /> Séries <ArrowUpRight size={14} />
          </Link>
          <Link to="/minha-lista">
            <Bookmark size={16} /> Minha lista <ArrowUpRight size={14} />
          </Link>
        </div>
      </div>

      {!data.availabilityFiltered && (
        <div className="section-container">
          <div className="availability-banner" role="status">
            <span className="flex items-center gap-2">
              <Info size={16} aria-hidden="true" />
              Catálogo completo — alguns títulos podem estar temporariamente indisponíveis para reprodução.
            </span>
          </div>
        </div>
      )}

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
        <ContentCarousel
          title="O cinema do momento"
          description="Uma seleção dos filmes populares no catálogo"
          movies={unique(popular)}
          loading={data.pending.includes('popular')}
          viewAllLink="/filmes"
        />
        <ContentCarousel
          title="Filmes em alta"
          description="Os dez destaques da semana"
          movies={data.trending.slice(0, 10)}
          ranked
          loading={data.pending.includes('trending')}
          viewAllLink="/top10"
        />
        <ContentCarousel
          title="Uma série para começar"
          movies={data.series.filter((item) => !data.trendingSeries.slice(0, 10).some((other) => other.id === item.id))}
          loading={data.pending.includes('series')}
          viewAllLink="/series"
        />
        <CatalogCollections />
        <ContentCarousel
          title="Na temporada de lançamentos"
          movies={data.nowPlaying}
          loading={data.pending.includes('nowPlaying')}
          viewAllLink="/filmes"
        />
        <CatalogSpotlight
          movie={data.topRated.find((item) => item.backdrop_path && item.overview)}
          label="Histórias que ficam"
        />
        <ContentCarousel
          title="Séries em alta"
          description="Dez séries que estão em evidência"
          movies={data.trendingSeries.slice(0, 10)}
          ranked
          loading={data.pending.includes('trendingSeries')}
          viewAllLink="/series"
        />
        <ContentCarousel
          title="Bem avaliados pelo público"
          movies={data.topRated}
          loading={data.pending.includes('topRated')}
          viewAllLink="/explorar?rating=8&sort=vote_average.desc"
        />
        <ContentCarousel
          title="Uma dose de adrenalina"
          movies={data.actionMovies}
          loading={data.pending.includes('actionMovies')}
          viewAllLink="/explorar?genre=28"
        />
        <ContentCarousel
          title="Para deixar o dia mais leve"
          movies={data.comedyMovies}
          loading={data.pending.includes('comedyMovies')}
          viewAllLink="/explorar?genre=35"
        />
      </div>
    </main>
  );
}
