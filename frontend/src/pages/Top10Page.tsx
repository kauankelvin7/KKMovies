import { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Film, Tv } from 'lucide-react';
import { getTrending, getTrendingSeries } from '../services/movieService';
import { Artwork } from '../components/Artwork';
import { getMovieTitle, getYear } from '../utils/helpers';
import { SkeletonCard } from '../components/ui/Skeleton';
import { ErrorMessage } from '../components/ui/ErrorBoundary';
import { prefetchRoute } from '../utils/routePrefetch';
import type { Movie } from '../types/movie';

export default function Top10Page() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: 'movie' | 'tv' = searchParams.get('type') === 'tv' ? 'tv' : 'movie';
  const [items, setItems] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const setTab = (next: 'movie' | 'tv') => {
    if (next === activeTab) return;
    setSearchParams(next === 'tv' ? { type: 'tv' } : {}, { replace: true });
  };

  useEffect(() => {
    let cancelled = false;
    document.title = `Top 10 ${activeTab === 'tv' ? 'Séries' : 'Filmes'} — KKMovies`;
    setLoading(true);
    setError(null);
    const fetcher = activeTab === 'tv' ? getTrendingSeries : getTrending;
    fetcher()
      .then((data) => {
        if (cancelled) return;
        const list: Movie[] = Array.isArray(data) ? data : data?.results || [];
        setItems(list.slice(0, 10));
      })
      .catch(() => {
        if (!cancelled) setError('Não conseguimos carregar os destaques da semana.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, retry]);

  if (error) return <ErrorMessage message={error} onRetry={() => setRetry((value) => value + 1)} />;

  return (
    <main className="ranking-page section-container">
      <div className="ranking-heading">
        <div>
          <p className="eyebrow">EM ALTA NO CATÁLOGO</p>
          <h1>
            TOP <span>10</span>
          </h1>
          <p>
            {activeTab === 'tv'
              ? 'As séries em destaque nesta semana.'
              : 'Os filmes em destaque nesta semana.'}
          </p>
        </div>
        <div className="ranking-controls" data-tv-row="top10-tabs">
          <div className="type-tabs" role="group" aria-label="Tipo do ranking Top 10">
            <button
              type="button"
              className={activeTab === 'movie' ? 'active' : ''}
              aria-pressed={activeTab === 'movie'}
              onClick={() => setTab('movie')}
            >
              <Film size={16} aria-hidden="true" />
              Filmes
            </button>
            <button
              type="button"
              className={activeTab === 'tv' ? 'active' : ''}
              aria-pressed={activeTab === 'tv'}
              onClick={() => setTab('tv')}
            >
              <Tv size={16} aria-hidden="true" />
              Séries
            </button>
          </div>
          <Link className="glass-button" to={activeTab === 'tv' ? '/series' : '/filmes'}>
            {activeTab === 'tv' ? 'Todas as séries' : 'Todos os filmes'}
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="catalog-grid">
          {Array.from({ length: 10 }, (_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      ) : (
        <div className="ranking-grid">
          {items.map((movie, index) => {
            const displayTitle = getMovieTitle(movie);
            const detailPath = `/${activeTab === 'tv' ? 'series' : 'filme'}/${movie.id}`;
            const year = getYear(movie.release_date || movie.first_air_date);
            return (
              <Link
                className={`ranking-card${index === 9 ? ' ranking-card-ten' : ''}`}
                key={`${activeTab}-${movie.id}`}
                to={detailPath}
                aria-label={`${index + 1}º lugar: ${displayTitle}`}
                onMouseEnter={() => prefetchRoute(detailPath)}
                onFocus={() => prefetchRoute(detailPath)}
              >
                <div className="ranking-art">
                  <span className="ranking-number" aria-hidden="true">
                    {index + 1}
                  </span>
                  <Artwork paths={[movie.poster_path, movie.backdrop_path]} title={displayTitle} className="ranking-poster" />
                </div>
                <div className="ranking-caption">
                  <h2>{displayTitle}</h2>
                  <p>
                    {year}
                    {movie.vote_average > 0 ? `${year ? ' · ' : ''}★ ${movie.vote_average.toFixed(1)}` : ''}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {!loading && !items.length && (
        <div className="collection-empty">
          <p>Não há destaques disponíveis agora.</p>
          <Link className="glass-button" to="/explorar">
            Explorar catálogo
          </Link>
        </div>
      )}
    </main>
  );
}
