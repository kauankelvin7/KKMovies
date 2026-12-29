import test from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateWithFloor, getBrazilCertification, getMovieTitle, translateGenreName, truncateText } from '../src/utils/helpers.ts';

test('getBrazilCertification extracts real BR rating for movies (e.g. Toy Story -> L) and never invents 14+', () => {
  const toyStory = {
    release_dates: {
      results: [
        { iso_3166_1: 'US', release_dates: [{ certification: 'G', type: 3 }] },
        { iso_3166_1: 'BR', release_dates: [{ certification: 'L', type: 3 }] },
      ],
    },
  };
  const cert = getBrazilCertification(toyStory);
  assert.equal(cert?.code, 'L');
  assert.equal(cert?.label, 'L');

  // When BR certification is absent, returns null (must hide badge, never fabricate 14+)
  const withoutBr = {
    release_dates: {
      results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'PG', type: 3 }] }],
    },
  };
  assert.equal(getBrazilCertification(withoutBr), null);
  assert.equal(getBrazilCertification({}), null);
});

test('getBrazilCertification extracts real BR content_ratings for series', () => {
  const series = {
    content_ratings: {
      results: [
        { iso_3166_1: 'US', rating: 'TV-MA' },
        { iso_3166_1: 'BR', rating: '16' },
      ],
    },
  };
  const cert = getBrazilCertification(series);
  assert.equal(cert?.code, '16');
  assert.equal(cert?.label, '16');

  const livreSeries = {
    content_ratings: {
      results: [{ iso_3166_1: 'BR', rating: 'AL' }],
    },
  };
  assert.equal(getBrazilCertification(livreSeries)?.code, 'L');
});

test('getMovieTitle falls back through title -> name -> original_title -> original_name', () => {
  assert.equal(getMovieTitle({ title: '', original_title: 'Spirited Away' }), 'Spirited Away');
  assert.equal(getMovieTitle({ title: 'Sem título', original_name: 'Dark' }), 'Dark');
  assert.equal(getMovieTitle({ name: 'Breaking Bad', original_name: 'Breaking Bad' }), 'Breaking Bad');
  assert.equal(getMovieTitle({}), 'Sem título');
});

test('truncateText avoids cutting words in half', () => {
  assert.equal(truncateText('Uma aventura mágica no espaço sideral', 17), 'Uma aventura…');
  assert.equal(truncateText('Curto', 20), 'Curto');
});

test('deduplicateWithFloor enforces minimum 8 cards even when most items overlap prior shelves', () => {
  const seen = new Set(Array.from({ length: 18 }, (_, i) => `movie-${i + 1}`));
  const candidateShelf = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, media_type: 'movie' }));
  // Only 2 unseen items (19, 20); floor of 8 must top up 6 deferred items without intra-row duplicates
  const result = deduplicateWithFloor(candidateShelf, seen, 'movie', 8);
  assert.equal(result.length, 8);
  assert.deepEqual(result.slice(0, 2).map((m) => m.id), [19, 20]);
  assert.equal(new Set(result.map((m) => m.id)).size, 8);

  // Small shelf (< 8 total) returns all available unique items without crashing
  const tiny = [{ id: 1, media_type: 'movie' }, { id: 2, media_type: 'movie' }, { id: 2, media_type: 'movie' }, { id: 3, media_type: 'movie' }];
  const tinyResult = deduplicateWithFloor(tiny, new Set(['movie-1', 'movie-2']), 'movie', 8);
  assert.deepEqual(tinyResult.map((m) => m.id), [3, 1, 2]);
});

test('translateGenreName localizes English TMDB TV/Movie genres to PT-BR', () => {
  assert.equal(translateGenreName('Sci-Fi & Fantasy'), 'Ficção Científica e Fantasia');
  assert.equal(translateGenreName('Action & Adventure'), 'Ação e Aventura');
  assert.equal(translateGenreName('War & Politics'), 'Guerra e Política');
  assert.equal(translateGenreName('Kids'), 'Infantil');
  assert.equal(translateGenreName('Drama'), 'Drama');
});
