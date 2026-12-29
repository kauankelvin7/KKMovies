import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Play, Plus, Check, Info, Film } from 'lucide-react';
import { getImageUrl, getStreamingUrl, getSeriesStreamingUrl } from '../services/movieService';
import { getMovieTitle, getYear, isNewRelease } from '../utils/helpers';
import { prefetchRoute, prefetchHls } from '../utils/routePrefetch';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import { useAppStore } from '../store/useAppStore';
import type { Movie } from '../types/movie';

interface Props {
  movie: Movie;
  rank?: number;
  landscape?: boolean;
  showOverlay?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

const MovieCard: React.FC<Props> = ({
  movie,
  rank,
  landscape = false,
  showOverlay = true,
}) => {
  const imgRef = useRef<HTMLImageElement>(null);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [useAlternate, setUseAlternate] = useState(false);

  const openPlayer = usePlayerStore((s) => s.openPlayer);
  const addToast = useAppStore((s) => s.addToast);

  const isSeries = movie.media_type === 'tv';
  const mediaType = isSeries ? 'tv' : 'movie';
  const detailHref = `/${isSeries ? 'series' : 'filme'}/${movie.id}`;

  const inList = useLibraryStore((s) =>
    s.watchlist.some((item) => item.id === movie.id && item.type === mediaType),
  );
  const revision = useLibraryStore((s) => s.revision);
  const toggleWatchlist = useLibraryStore((s) => s.toggleWatchlist);
  const getProgressPercentage = useLibraryStore((s) => s.getProgressPercentage);
  const getLastEpisode = useLibraryStore((s) => s.getLastEpisode);

  const primaryPath = landscape ? movie.backdrop_path : movie.poster_path;
  const alternatePath = landscape ? movie.poster_path : movie.backdrop_path;
  const imagePath = useAlternate ? alternatePath : primaryPath || alternatePath;
  const imgSrc = getImageUrl(imagePath, landscape ? 'w780' : 'w342');
  const imgSrcSet = imagePath
    ? landscape
      ? `${getImageUrl(imagePath, 'w300')} 300w, ${getImageUrl(imagePath, 'w780')} 780w`
      : `${getImageUrl(imagePath, 'w342')} 342w, ${getImageUrl(imagePath, 'w500')} 500w`
    : undefined;
  const imgSizes = landscape
    ? '(max-width: 767px) 80vw, 380px'
    : '(max-width: 767px) 44vw, (max-width: 1100px) 24vw, 17vw';

  useEffect(() => {
    setImgError(false);
    setUseAlternate(false);
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setImgLoaded(true);
    } else {
      setImgLoaded(false);
    }
  }, [movie.id, primaryPath, alternatePath]);

  // Also detect cached images synchronously after src updates
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, [imgSrc]);

  void revision;
  const progressPercent = getProgressPercentage(
    movie.id,
    isSeries ? movie.season : undefined,
    isSeries ? movie.episode : undefined,
  );

  const handlePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const title = getMovieTitle(movie);
    if (isSeries) {
      const lastEp = getLastEpisode(movie.id);
      const season = movie.season ?? lastEp?.season ?? 1;
      const episode = movie.episode ?? lastEp?.episode ?? 1;
      openPlayer({
        streamUrl: getSeriesStreamingUrl(movie.id, season, episode),
        movieId: movie.id,
        movieTitle: title,
        posterPath: movie.poster_path || '',
        backdropPath: movie.backdrop_path || '',
        mediaType: 'tv',
        episodeInfo: {
          season,
          episode,
          name: lastEp?.name || '',
          still_path: null,
        },
      });
    } else {
      openPlayer({
        streamUrl: getStreamingUrl(movie.id, movie.imdb_id),
        movieId: movie.id,
        movieTitle: title,
        posterPath: movie.poster_path || '',
        backdropPath: movie.backdrop_path || '',
        mediaType: 'movie',
        imdbId: movie.imdb_id,
      });
    }
  };

  const handleToggleList = (e: React.MouseEvent) => {
    e.stopPropagation();
    const added = toggleWatchlist({
      id: movie.id,
      type: mediaType,
      title: getMovieTitle(movie),
      posterPath: movie.poster_path,
      backdropPath: movie.backdrop_path,
      voteAverage: movie.vote_average,
      releaseDate: movie.release_date,
    });
    addToast(
      added ? 'Adicionado à sua lista' : 'Removido da sua lista',
      added ? 'success' : 'info',
    );
  };

  const badge = (() => {
    if (rank && rank <= 10) return null;
    if (landscape && isSeries && movie.season !== undefined && movie.episode !== undefined) {
      return (
        <span className="badge badge-episode-glass">
          T{movie.season} · E{movie.episode}
        </span>
      );
    }
    if (isNewRelease(movie.release_date)) return <span className="badge badge-new">Novo</span>;
    return null;
  })();

  const displayTitle = getMovieTitle(movie);
  const year = getYear(movie.release_date || movie.first_air_date || '');

  return (
    <div
      className={`media-card relative flex-shrink-0 group ${landscape ? 'landscape' : ''} ${
        rank && rank <= 10 ? 'ranked-card' : ''
      } ${rank === 10 ? 'ranked-card-ten' : ''}`}
    >
      {rank && rank <= 10 && (
        <div
          className={`home-ranking-number pointer-events-none select-none ${rank === 10 ? 'ranking-double' : ''}`}
          aria-hidden="true"
        >
          <span>{rank}</span>
        </div>
      )}

      <div className={`card-movie ${landscape ? 'card-landscape' : ''}`}>
        <Link
          to={detailHref}
          className="card-movie-link"
          aria-label={`${rank ? `${rank}. ` : ''}${displayTitle}`}
          onMouseEnter={() => prefetchRoute(detailHref)}
          onFocus={() => prefetchRoute(detailHref)}
        >
          {/* Animated shimmer skeleton while image loads */}
          {imgSrc && !imgLoaded && !imgError && (
            <div className="skeleton absolute inset-0 rounded-none" aria-hidden="true" />
          )}

          {imgSrc && !imgError ? (
            <img
              ref={imgRef}
              src={imgSrc}
              srcSet={imgSrcSet}
              sizes={imgSizes}
              alt={displayTitle}
              loading="lazy"
              decoding="async"
              width={landscape ? 780 : 342}
              height={landscape ? 439 : 513}
              onLoad={() => setImgLoaded(true)}
              onError={() => {
                if (!useAlternate && alternatePath && alternatePath !== imagePath) {
                  setUseAlternate(true);
                  setImgLoaded(false);
                } else {
                  setImgError(true);
                }
              }}
              className={`img-blur-load ${imgLoaded ? 'loaded' : ''}`}
            />
          ) : (
            <div className="poster-fallback">
              <Film className="poster-fallback-icon" size={26} aria-hidden="true" />
              <span>{displayTitle}</span>
            </div>
          )}

          {/* Specular diagonal sheen on hover */}
          <span className="card-sheen" aria-hidden="true" />

          {badge && <div className="absolute top-2.5 left-2.5 z-10">{badge}</div>}

          <div className="card-gradient" />
          <div className="card-title">{displayTitle}</div>

          {progressPercent > 0 && progressPercent < 100 && (
            <div className="card-progress" aria-label={`${progressPercent}% assistido`}>
              <div className="card-progress-fill" style={{ width: `${progressPercent}%` }} />
            </div>
          )}
        </Link>

        {showOverlay && (
          <div className="card-overlay">
            <button
              type="button"
              className="card-play-btn glass-card hover:scale-105 active:scale-95 transition-transform"
              onClick={handlePlay}
              onMouseEnter={prefetchHls}
              onFocus={prefetchHls}
              aria-label={`Assistir ${displayTitle}`}
            >
              <Play className="w-5 h-5 text-white ml-0.5" fill="currentColor" />
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                className="card-action-btn glass-card hover:border-[var(--accent-blue-border)] transition-colors"
                onClick={handleToggleList}
                aria-label={inList ? `Remover ${displayTitle} da lista` : `Adicionar ${displayTitle} à lista`}
                aria-pressed={inList}
              >
                {inList ? (
                  <Check className="w-3.5 h-3.5 text-[var(--accent-blue)]" />
                ) : (
                  <Plus className="w-3.5 h-3.5 text-white" />
                )}
              </button>
              <Link
                to={detailHref}
                className="card-action-btn glass-card hover:border-[var(--accent-blue-border)] transition-colors"
                aria-label={`Ver detalhes de ${displayTitle}`}
              >
                <Info className="w-3.5 h-3.5 text-white" />
              </Link>
            </div>

            <div className="card-meta justify-center">
              {movie.vote_average > 0 && (
                <span className="text-[var(--accent-gold)] flex items-center gap-0.5 font-medium text-[11px]">
                  ★ {movie.vote_average.toFixed(1)}
                </span>
              )}
              {movie.vote_average > 0 && year && <span className="text-[var(--text-hint)]">·</span>}
              <span className="text-[var(--text-secondary)] text-[11px] font-medium">{year}</span>
            </div>
          </div>
        )}
      </div>

      <p className="poster-caption">{displayTitle}</p>
      <div className="poster-meta">
        <span>{isSeries ? 'Série' : 'Filme'}</span>
        {year && <span>{year}</span>}
      </div>
    </div>
  );
};

export default React.memo(MovieCard);
