const { test } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const catalog = require('../dist/services/catalog.service');

test('player URLs validate identifiers and use the single documented provider', () => {
  assert.equal(catalog.playerUrl('movie', 'tt0068646'), 'https://warezcdn.sbs/filme/tt0068646#color:a78bfa#noLink#transparent');
  assert.equal(catalog.playerUrl('tv', '1396', '0', '1'), 'https://warezcdn.sbs/serie/1396/0/1#color:a78bfa#noLink#transparent#noEpList');
  assert.equal(catalog.playerUrl('tv', '1396'), 'https://warezcdn.sbs/serie/1396#color:a78bfa#noLink#transparent#noEpList');
  for (const id of ['../test', '0', '123#evil', 'https://other.example']) assert.throws(() => catalog.playerUrl('movie', id), /inválido/);
  assert.throws(() => catalog.playerUrl('tv', '1396', '1', '0'), /inválido/);
});

test('pagination rejects malformed and unbounded pages', () => {
  assert.equal(catalog.pageNumber(undefined), 1);
  assert.equal(catalog.pageNumber('500'), 500);
  for (const input of ['2x', -1, 0, 501, 1.5, 'NaN']) assert.throws(() => catalog.pageNumber(input), /página/);
});

test('upstream availability, request deduplication, details, search and errors', async () => {
  const original = axios.get;
  process.env.TMDB_API_KEY = 'test-only';
  let metadataCalls = 0;
  let failureCalls = 0;
  axios.get = async (url, options) => {
    await new Promise(resolve => setTimeout(resolve, 5));
    if (url.endsWith('/lista')) {
      if (options.params.category === 'filme') return { data: ['101', '102'] };
      throw { isAxiosError: true, response: { status: 503 } };
    }
    if (url.endsWith('/movie/101/videos')) return { data: { results: [{ key: 'trailer' }] } };
    if (url.endsWith('/tv/201/season/0')) return { data: { episodes: [{ episode_number: 1 }] } };
    if (url.endsWith('/movie/101')) return { data: { id: 101, title: 'Filme de teste', append: options.params.append_to_response } };
    if (url.endsWith('/tv/201')) return { data: { id: 201, name: '', original_name: 'Série Original', append: options.params.append_to_response } };
    if (url.endsWith('/search/multi')) return { data: { page: 1, total_pages: 1, results: [{ id: 101, media_type: 'movie' }, { id: 201, media_type: 'tv', name: 'Série' }, { id: 101, media_type: 'person' }, { id: 999, media_type: 'movie' }] } };
    if (url.endsWith('/movie/upcoming')) { failureCalls++; throw { isAxiosError: true, response: { status: 503 } }; }
    metadataCalls++;
    return { data: { page: 1, total_pages: 1000, results: [{ id: 101, title: 'Disponível' }, { id: 999, title: 'Fora do provedor' }] } };
  };
  try {
    const [a, b] = await Promise.all([catalog.catalogRoute('movie', ['popular'], {}), catalog.catalogRoute('movie', ['popular'], {})]);
    assert.equal(metadataCalls, 1);
    assert.deepEqual(a, b);
    assert.deepEqual(a.results.map(item => item.id), [101]);
    assert.equal(a.total_pages, 500);
    const movieDetail = await catalog.catalogRoute('movie', ['101'], {});
    assert.equal(movieDetail.title, 'Filme de teste');
    assert.equal(movieDetail.append, 'external_ids,release_dates');
    const seriesDetail = await catalog.catalogRoute('tv', ['201'], {});
    assert.equal(seriesDetail.title, 'Série Original');
    assert.equal(seriesDetail.name, 'Série Original');
    assert.equal(seriesDetail.append, 'external_ids,content_ratings');
    assert.equal((await catalog.catalogRoute('movie', ['101', 'videos'], {})).results.length, 1);
    assert.equal((await catalog.catalogRoute('tv', ['201', 'season', '0'], {})).episodes.length, 1);
    const unfilteredSeries = await catalog.catalogRoute('tv', ['popular'], {});
    assert.equal(unfilteredSeries.availability_filtered, false);
    assert.deepEqual(unfilteredSeries.results.map(item => item.id), [101, 999]);
    assert.equal((await catalog.catalogRoute('movie', ['search-multi'], { query: 'teste' })).results.length, 2);
    await assert.rejects(catalog.catalogRoute('movie', ['999'], {}), error => error.status === 404);
    await assert.rejects(catalog.catalogRoute('movie', ['search'], {}), error => error.status === 400);
    await assert.rejects(catalog.catalogRoute('movie', ['101', 'unknown'], {}), error => error.status === 404);
    await assert.rejects(catalog.streamingRoute(['list'], { category: 'canais' }), error => error.status === 400);
    for (let n = 0; n < 2; n++) await assert.rejects(catalog.catalogRoute('movie', ['upcoming'], {}), error => error.status === 502);
    assert.equal(failureCalls, 2, 'upstream failures must not be cached');
  } finally { axios.get = original; delete process.env.TMDB_API_KEY; }
});

test('player service extracts direct HLS/VTT streams and sanitizes ad scripts/iframes', () => {
  const player = require('../dist/services/player.service');
  const sampleHtml = `<!doctype html><html><head><script src="https://popads.net/ad.js"></script><script>window.popunder = 1;</script></head><body><iframe src="https://exoclick.com/banner"></iframe><iframe width="0" height="0" src="https://tracker.example/px"></iframe><script>var src = "https://cdn.video.example/live/master.m3u8?token=abc"; var sub = "https://cdn.video.example/subs/pt-br.vtt";</script></body></html>`;
  const extracted = player.extractStreamsFromHtml(sampleHtml, 'https://warezcdn.sbs');
  assert.equal(extracted.hls, 'https://cdn.video.example/live/master.m3u8?token=abc');
  assert.equal(extracted.subtitles.length, 1);
  assert.equal(extracted.subtitles[0].lang, 'pt');

  const sanitized = player.sanitizeEmbedHtml(sampleHtml, 'https://warezcdn.sbs');
  assert.ok(!sanitized.includes('popads.net'));
  assert.ok(!sanitized.includes('exoclick.com'));
  assert.ok(!sanitized.includes('window.popunder'));
  assert.ok(sanitized.includes('<base href="https://warezcdn.sbs/">'));
  assert.ok(sanitized.includes('data-kkm-shield'));
  assert.ok(sanitized.includes('kkm-player-back'));
});

test('resolveStream falls back silently to direct embed when provider blocks datacenter IP', async () => {
  const player = require('../dist/services/player.service');
  const original = axios.get;
  axios.get = async () => ({ status: 403, data: '<html><body>Just a moment... cf-browser-verification</body></html>' });
  try {
    const res = await player.resolveStream('movie', '550');
    assert.equal(res.mode, 'direct');
    assert.equal(res.streamUrl, 'https://warezcdn.sbs/filme/550#color:a78bfa#noLink#transparent');
  } finally {
    axios.get = original;
  }
});

test('live channels and events validate provider origin and normalize payloads', async () => {
  const original = axios.get;
  axios.get = async (url, options) => {
    if (url.endsWith('/lista')) {
      const cat = options.params.category;
      if (cat === 'canais') {
        return {
          data: [
            { id: 'c1', name: 'ESPN Brasil', category: 'Esportes', url: 'https://warezcdn.sbs/canal/espn' },
            { id: 'bad', name: 'Evil', category: 'Esportes', url: 'https://evil.example/popunder' },
          ],
        };
      }
      if (cat === 'channel_categories') {
        return { data: [{ id: 'esportes', name: 'Esportes' }, 'Filmes'] };
      }
      if (cat === 'eventos') {
        return {
          data: [
            { id: 'e1', title: 'Time A x Time B', sport: 'Futebol', status: 'live', start_time: '20:00', play_event_url: 'https://warezcdn.sbs/evento/1' },
            { id: 'e2', title: 'Outro', sport: 'Futebol', status: 'upcoming', play_event_url: 'https://evil.example/x' },
          ],
        };
      }
      if (cat === 'event_categories') {
        return { data: [{ id: 'futebol', name: 'Futebol' }] };
      }
    }
    throw new Error('unexpected request: ' + url);
  };
  try {
    const ch = await catalog.streamingRoute(['channels'], {});
    assert.equal(ch.items.length, 1);
    assert.equal(ch.items[0].streamUrl, 'https://warezcdn.sbs/canal/espn#color:a78bfa#noLink#transparent');
    const cats = await catalog.streamingRoute(['channel-categories'], {});
    assert.equal(cats.categories.length, 2);
    const ev = await catalog.streamingRoute(['events'], {});
    assert.equal(ev.items.length, 1);
    assert.equal(ev.items[0].status, 'live');
    assert.equal(ev.items[0].playEventUrl, 'https://warezcdn.sbs/evento/1#color:a78bfa#noLink#transparent');
    const ecats = await catalog.streamingRoute(['event-categories'], {});
    assert.equal(ecats.categories.length, 1);
  } finally {
    axios.get = original;
  }
});

test('discover applies tiered safe vote_count.gte only on vote_average sort and falls back if empty', async () => {
  const original = axios.get;
  process.env.TMDB_API_KEY = 'test-only';
  const captured = [];
  axios.get = async (url, options) => {
    if (url.endsWith('/lista')) throw { isAxiosError: true, response: { status: 503 } };
    captured.push({ url, params: options.params });
    // Simulate niche query returning empty at floor 20 so retry with 5 is verified
    if (options.params.with_original_language === 'ja' && options.params['vote_count.gte'] === 20) {
      return { data: { page: 1, total_pages: 1, results: [] } };
    }
    return { data: { page: 1, total_pages: 1, results: [{ id: 101, title: 'Ok' }] } };
  };
  try {
    await catalog.catalogRoute('movie', ['discover'], { sort_by: 'vote_average.desc' });
    await catalog.catalogRoute('tv', ['discover'], { sort_by: 'vote_average.desc' });
    await catalog.catalogRoute('movie', ['discover'], { sort_by: 'vote_average.desc', with_genres: '99' });
    await catalog.catalogRoute('movie', ['discover'], { sort_by: 'vote_average.desc', with_genres: '99', with_original_language: 'ja' });
    await catalog.catalogRoute('movie', ['discover'], { sort_by: 'vote_average.desc', with_genres: '99', with_original_language: 'ja', page: '2' });
    await catalog.catalogRoute('movie', ['discover'], { sort_by: 'popularity.desc', with_genres: '99' });

    assert.equal(captured[0].params['vote_count.gte'], 200);
    assert.equal(captured[1].params['vote_count.gte'], 100);
    assert.equal(captured[2].params['vote_count.gte'], 50);
    assert.equal(captured[3].params['vote_count.gte'], 20);
    assert.equal(captured[4].params['vote_count.gte'], 5, 'niche empty query on page 1 should retry with floor 5');
    assert.equal(captured[5].params.page, 2);
    assert.equal(captured[5].params['vote_count.gte'], 5, 'page 2 must keep consistent relaxed floor 5');
    assert.equal(captured[6].params['vote_count.gte'], undefined, 'popularity sort must not inject vote_count.gte');
  } finally {
    axios.get = original;
    delete process.env.TMDB_API_KEY;
  }
});

test('streaming routes return private, no-store while public TMDB catalog uses shared cache', async () => {
  const { contentRouter } = require('../dist/routes/catalog.routes');
  const original = axios.get;
  process.env.TMDB_API_KEY = 'test-only';
  axios.get = async (url) => {
    if (url.endsWith('/lista')) return { data: [{ id: 'c1', name: 'Canal 1', category: 'Geral', url: 'https://warezcdn.sbs/canal/c1' }] };
    if (url.includes('warezcdn.sbs')) return { status: 403, data: 'blocked' };
    return { data: { page: 1, total_pages: 1, results: [{ id: 101, title: 'Filme' }] } };
  };
  const invoke = (type, path, query = {}) =>
    new Promise((resolve, reject) => {
      const router = contentRouter(type);
      const headers = {};
      const req = { method: 'GET', path, url: path, query };
      const res = {
        statusCode: 200,
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        status(code) { this.statusCode = code; return this; },
        json(body) { resolve({ statusCode: this.statusCode, headers, body }); },
        send(body) { resolve({ statusCode: this.statusCode, headers, body }); },
      };
      router(req, res, reject);
    });
  try {
    const resolveRes = await invoke('streaming', '/resolve', { type: 'movie', id: '550' });
    const channelsRes = await invoke('streaming', '/channels');
    const movieListRes = await invoke('movie', '/popular');
    assert.equal(resolveRes.headers['cache-control'], 'private, no-store');
    assert.equal(channelsRes.headers['cache-control'], 'private, no-store');
    assert.equal(movieListRes.headers['cache-control'], 'public, max-age=600');
  } finally {
    axios.get = original;
    delete process.env.TMDB_API_KEY;
  }
});
