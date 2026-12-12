import { useState, useEffect, useMemo, useRef } from 'react';
import { Play, Plus, Check, ArrowRight, ChevronLeft, ChevronRight, Pause } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getImageUrl, getStreamingUrl, getSeriesStreamingUrl } from '../services/movieService';
import { usePlayerStore } from '../store/usePlayerStore';
import { useAppStore } from '../store/useAppStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { getMovieTitle } from '../utils/helpers';
import type { Movie } from '../types/movie';

const SLIDE_DURATION_MS = 8000;

export function HeroBanner({ movies, loading }: { movies: Movie[]; loading?: boolean }) {
  const picks = useMemo(() => movies.filter((movie) => movie.backdrop_path).slice(0, 5), [movies]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [artLoaded, setArtLoaded] = useState(false);
  const [artFailed, setArtFailed] = useState(false);
  const [blurFailed, setBlurFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const blurRef = useRef<HTMLImageElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  const isAutoPlaying = !paused && !hovered && !reducedMotion && picks.length > 1;

  useEffect(() => {
    if (!isAutoPlaying) return;
    const timer = setInterval(() => {
      if (!document.hidden) setIndex((value) => (value + 1) % picks.length);
    }, SLIDE_DURATION_MS);
    return () => clearInterval(timer);
  }, [isAutoPlaying, picks.length]);

  const activeIdx = index % Math.max(picks.length, 1);
  const movie = picks[activeIdx];
  const nextMovie = picks.length > 1 ? picks[(activeIdx + 1) % picks.length] : null;

  // Preload next slide (blur + main) so the blur layer is ready under the main fade
  useEffect(() => {
    if (!nextMovie?.backdrop_path) return;
    const blur = new Image();
    blur.src = getImageUrl(nextMovie.backdrop_path, 'w780');
    const img = new Image();
    img.src = getImageUrl(nextMovie.backdrop_path, 'w1280');
  }, [nextMovie?.id, nextMovie?.backdrop_path]);

  useEffect(() => {
    const el = imgRef.current;
    const blur = blurRef.current;
    const done = (node: HTMLImageElement | null) => !!node && node.complete && !!node.currentSrc;
    setArtLoaded(!!el && done(el) && el.naturalWidth > 0);
    setArtFailed(!!el && done(el) && el.naturalWidth === 0);
    setBlurFailed(!!blur && done(blur) && blur.naturalWidth === 0);
  }, [movie?.id, movie?.backdrop_path]);

  const openPlayer = usePlayerStore((state) => state.openPlayer);
  const toast = useAppStore((state) => state.addToast);
  const watchlist = useLibraryStore((state) => state.watchlist);
  const toggleWatchlist = useLibraryStore((state) => state.toggleWatchlist);
  const getLastEpisode = useLibraryStore((state) => state.getLastEpisode);

  if (!movie && loading) {
    return (
      <section className="cinema-hero" aria-label="Carregando destaques" aria-busy="true">
        <div className="cinema-hero-content section-container">
          <span className="hero-eyebrow-pill skeleton" style={{ width: 168, height: 28 }} />
          <div className="hero-loading-content">
            <div className="loading-title skeleton" />
            <div className="loading-line skeleton" />
            <div className="loading-line skeleton" />
            <div className="loading-actions skeleton" />
          </div>
        </div>
      </section>
    );
  }

  if (!movie) {
    return (
      <section className="section-container pt-32 pb-10">
        <span className="hero-eyebrow-pill">
          <span className="live-dot" /> KKMovies
        </span>
        <h1 className="hero-title mt-4">Filmes e séries para explorar.</h1>
        <Link className="glass-button mt-6" to="/explorar">
          Explorar catálogo <ArrowRight size={18} />
        </Link>
      </section>
    );
  }

  const isTV = movie.media_type === 'tv';
  const title = getMovieTitle(movie);
  const artClass = artFailed ? 'is-failed' : artLoaded ? 'is-loaded' : 'is-loading';
  const inList = watchlist.some((item) => item.id === movie.id && item.type === (isTV ? 'tv' : 'movie'));
  const lastEp = isTV ? getLastEpisode(movie.id) : null;
  const year = (movie.release_date || movie.first_air_date || '').slice(0, 4);

  const toggleList = () => {
    const added = toggleWatchlist({
      id: movie.id,
      type: isTV ? 'tv' : 'movie',
      title,
      posterPath: movie.poster_path,
      backdropPath: movie.backdrop_path,
      voteAverage: movie.vote_average,
      releaseDate: movie.release_date,
    });
    toast(added ? 'Adicionado à sua lista' : 'Removido da sua lista', added ? 'success' : 'info');
  };

  const handlePlay = () => {
    if (isTV) {
      const season = lastEp?.season ?? 1;
      const episode = lastEp?.episode ?? 1;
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

  return (
    <section
      className={`cinema-hero ${isAutoPlaying ? 'hero-ken-burns' : 'hero-paused'}${artFailed ? ' art-failed' : ''}`}
      aria-label="Destaques do catálogo"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setHovered(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHovered(false);
      }}
      onTouchStart={(event) => {
        const point = event.touches[0];
        touch.current = event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
      }}
      onTouchCancel={() => {
        touch.current = null;
      }}
      onTouchEnd={(event) => {
        const start = touch.current;
        touch.current = null;
        if (!start || picks.length < 2) return;
        const point = event.changedTouches[0];
        const delta = point.clientX - start.x;
        if (Math.abs(delta) > 55 && Math.abs(delta) > Math.abs(point.clientY - start.y) * 1.5) {
          setIndex((value) => (value + (delta < 0 ? 1 : picks.length - 1)) % picks.length);
          setPaused(true);
        }
      }}
    >
      {(artFailed || blurFailed) && <div className="cinema-hero-fallback" aria-hidden="true" />}
      {!blurFailed && (
        <img
          ref={blurRef}
          key={`blur-${movie.id}`}
          className="cinema-hero-art-blur"
          src={getImageUrl(movie.backdrop_path, 'w780')}
          alt=""
          aria-hidden="true"
          decoding="async"
          onError={() => setBlurFailed(true)}
        />
      )}
      <img
        ref={imgRef}
        key={movie.id}
        className={`cinema-hero-art ${artClass}`}
        src={getImageUrl(movie.backdrop_path, 'w1280')}
        alt=""
        aria-hidden={artFailed || undefined}
        decoding="async"
        {...({ fetchpriority: 'high' } as Record<string, string>)}
        onLoad={() => {
          setArtLoaded(true);
          setArtFailed(false);
        }}
        onError={() => {
          setArtLoaded(false);
          setArtFailed(true);
        }}
      />
      <div className="cinema-hero-shade" aria-hidden="true" />
      <div className="cinema-hero-ambient" aria-hidden="true" />

      <div className="cinema-hero-content section-container">
        <div className="cinema-hero-main">
          <div className="cinema-hero-copy">
            <span className="hero-eyebrow-pill">
              <span className="live-dot" /> Em destaque · {isTV ? 'Série' : 'Filme'}
            </span>
            <h1 className="hero-title">{title}</h1>
            <div className="hero-metadata">
              {year && <span>{year}</span>}
              {movie.vote_average > 0 && (
                <>
                  {year && <span className="hero-meta-dot" aria-hidden="true" />}
                  <span className="text-amber-200 font-semibold">★ {movie.vote_average.toFixed(1)}</span>
                </>
              )}
              <span className="hero-meta-dot" aria-hidden="true" />
              <span>{isTV ? 'Série' : 'Filme'}</span>
            </div>
            <p className="hero-synopsis">{movie.overview}</p>
            <div className="hero-actions" data-tv-row="hero-actions">
              <button className="glass-button primary" onClick={handlePlay}>
                <Play size={19} fill="currentColor" />
                {isTV && lastEp
                  ? `Continuar T${lastEp.season} · E${lastEp.episode}`
                  : 'Assistir agora'}
              </button>
              <button className="glass-button" onClick={toggleList} aria-pressed={inList}>
                {inList ? <Check size={19} /> : <Plus size={19} />} Minha lista
              </button>
              <Link className="hero-details" to={`/${isTV ? 'series' : 'filme'}/${movie.id}`}>
                Detalhes <ArrowRight size={17} />
              </Link>
            </div>
          </div>

          {picks.length > 1 && (
            <div className="hero-pagination" data-tv-row="hero-pagination">
              <div className="hero-pagination-pill">
                <span className="hero-counter">
                  {String(activeIdx + 1).padStart(2, '0')}
                  <span> / {String(picks.length).padStart(2, '0')}</span>
                </span>
                <div className="hero-bars" role="tablist" aria-label="Destaques">
                  {picks.map((pick, i) => {
                    const active = i === activeIdx;
                    return (
                      <button
                        key={`${pick.id}-${active ? index : 'idle'}`}
                        className={`hero-bar ${active ? 'active' : ''}`}
                        aria-label={`Mostrar ${getMovieTitle(pick)}`}
                        aria-pressed={active}
                        onClick={() => setIndex(i)}
                      >
                        <span
                          className="hero-bar-fill"
                          style={
                            active && isAutoPlaying
                              ? { animationDuration: `${SLIDE_DURATION_MS}ms` }
                              : undefined
                          }
                        />
                      </button>
                    );
                  })}
                </div>
                {!reducedMotion && (
                  <button
                    className="hero-ctrl-btn"
                    aria-label={paused ? 'Retomar slides' : 'Pausar slides'}
                    aria-pressed={paused}
                    onClick={() => setPaused((v) => !v)}
                  >
                    {paused ? <Play size={13} fill="currentColor" /> : <Pause size={13} />}
                  </button>
                )}
                <button
                  className="hero-ctrl-btn"
                  aria-label="Destaque anterior"
                  onClick={() => setIndex((index + picks.length - 1) % picks.length)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  className="hero-ctrl-btn"
                  aria-label="Próximo destaque"
                  onClick={() => setIndex((index + 1) % picks.length)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
