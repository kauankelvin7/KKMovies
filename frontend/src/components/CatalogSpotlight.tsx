import { Link } from 'react-router-dom';
import { ArrowRight, Sparkles } from 'lucide-react';
import { getImageUrl } from '../services/movieService';
import { getMovieTitle } from '../utils/helpers';
import type { Movie } from '../types/movie';

export function CatalogSpotlight({ movie, label = 'Escolha da curadoria' }: { movie?: Movie; label?: string }) {
  if (!movie?.backdrop_path) return null;
  const title = getMovieTitle(movie);
  const year = (movie.release_date || movie.first_air_date || '').slice(0, 4);

  return (
    <section className="catalog-spotlight section-container" aria-label={`${label}: ${title}`}>
      <Link to={`/${movie.media_type === 'tv' ? 'series' : 'filme'}/${movie.id}`} className="spotlight-card">
        <img
          src={getImageUrl(movie.backdrop_path, 'w1280')}
          srcSet={`${getImageUrl(movie.backdrop_path, 'w780')} 780w, ${getImageUrl(movie.backdrop_path, 'w1280')} 1280w`}
          sizes="(max-width: 767px) 100vw, 90vw"
          alt=""
          loading="lazy"
          decoding="async"
          onError={(event) => {
            event.currentTarget.style.visibility = 'hidden';
          }}
        />
        <div className="spotlight-vignette" aria-hidden="true" />
        <div className="spotlight-copy">
          <span className="spotlight-badge">
            <Sparkles size={12} aria-hidden="true" /> {label}
          </span>
          <h2>{title}</h2>
          {(year || movie.vote_average > 0) && (
            <div className="spotlight-meta">
              {year && <span>{year}</span>}
              {movie.vote_average > 0 && <span className="text-amber-200">★ {movie.vote_average.toFixed(1)}</span>}
            </div>
          )}
          <p>{movie.overview}</p>
          <span className="spotlight-cta">
            Conhecer o título <ArrowRight size={16} aria-hidden="true" />
          </span>
        </div>
      </Link>
    </section>
  );
}
