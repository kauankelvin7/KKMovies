import { useEffect, useMemo, useRef, useState } from 'react';
import { Radio, Search, Play, Trophy, Tv, Clock, RefreshCw, X } from 'lucide-react';
import { useTVMode } from '../hooks/useTVMode';
import {
  getLiveChannelCategories,
  getEventCategories,
  getLiveChannels,
  getLiveEvents,
  invalidateLiveChannelsCache,
  type LiveCategory,
  type LiveChannel,
  type LiveEvent,
} from '../services/movieService';
import { usePlayerStore } from '../store/usePlayerStore';
import { useDebounce } from '../hooks/useDebounce';
import { prefetchHls } from '../utils/routePrefetch';

type LiveTab = 'channels' | 'events';
const CHANNELS_BATCH_SIZE = 36;

function getChannelMonogram(name: string): string {
  const cleaned = name.replace(/[|•·–—-]+/g, ' ').trim();
  if (!cleaned) return 'TV';
  if (cleaned.length <= 3) return cleaned.toUpperCase();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    return words[0].slice(0, 3).toUpperCase();
  }
  const letters = words
    .filter((w) => !/^(?:hd|fhd|4k|sd|tv|br)$/i.test(w))
    .slice(0, 3);
  const source = letters.length > 0 ? letters : words.slice(0, 3);
  if (source.length === 1) return source[0].slice(0, 3).toUpperCase();
  return source
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 3);
}

function ChannelLogo({ logo, name }: { logo: string | null; name: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logo]);

  if (!logo || failed) {
    return (
      <div className="live-channel-logo live-channel-logo--fallback" aria-hidden="true">
        <span className="live-channel-monogram">{getChannelMonogram(name)}</span>
      </div>
    );
  }

  return (
    <div className="live-channel-logo">
      <img
        src={logo}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export default function LiveTVPage() {
  const openPlayer = usePlayerStore((s) => s.openPlayer);
  const { isTV } = useTVMode();
  const pageRef = useRef<HTMLElement>(null);
  const initialFocusDone = useRef(false);

  const [tab, setTab] = useState<LiveTab>('channels');
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounce(query.trim(), 250);

  // Channels state
  const [channelCategories, setChannelCategories] = useState<LiveCategory[]>([]);
  const [selectedGenre, setSelectedGenre] = useState('');
  const [channels, setChannels] = useState<LiveChannel[]>([]);
  const [visibleCount, setVisibleCount] = useState(CHANNELS_BATCH_SIZE);
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [channelsUnavailable, setChannelsUnavailable] = useState(false);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const focusNextIndexRef = useRef<number | null>(null);

  // Events state
  const [eventCategories, setEventCategories] = useState<LiveCategory[]>([]);
  const [selectedSport, setSelectedSport] = useState('');
  const [liveOnly, setLiveOnly] = useState(false);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [eventsUnavailable, setEventsUnavailable] = useState(false);

  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    document.title = 'TV ao Vivo — KKMovies';
  }, []);

  // In TV Mode, focus the first category chip or channel card once loaded so focus never strands on body
  useEffect(() => {
    if (!isTV || loadingChannels || initialFocusDone.current) return;
    const root = pageRef.current;
    if (!root) return;
    const active = document.activeElement as HTMLElement | null;
    const onHeaderRefresh = Boolean(active?.closest('.live-tv-header'));
    if (!active || active === document.body || active.id === 'page-content' || onHeaderRefresh || !root.contains(active)) {
      const target =
        root.querySelector<HTMLElement>('[data-tv-row="live-categories"] .live-chip') ||
        root.querySelector<HTMLElement>('.live-channel-card');
      if (target) {
        initialFocusDone.current = true;
        target.focus({ preventScroll: true });
      }
    }
  }, [isTV, loadingChannels, channelCategories.length, channels.length]);

  // Load categories once (or on manual refresh)
  useEffect(() => {
    let cancelled = false;
    getLiveChannelCategories(reloadTick > 0)
      .then((res) => { if (!cancelled) setChannelCategories(res.categories); })
      .catch(() => { if (!cancelled) setChannelCategories([]); });
    getEventCategories()
      .then((res) => { if (!cancelled) setEventCategories(res.categories); })
      .catch(() => { if (!cancelled) setEventCategories([]); });
    return () => { cancelled = true; };
  }, [reloadTick]);

  // Load channels (3-layer fallback: API -> direct -> bundled snapshot)
  useEffect(() => {
    let cancelled = false;
    setLoadingChannels(true);
    getLiveChannels({
      q: tab === 'channels' && debouncedQuery ? debouncedQuery : undefined,
      genre: selectedGenre || undefined,
      forceRefresh: reloadTick > 0,
    })
      .then((res) => {
        if (cancelled) return;
        setChannels(res.items);
        setVisibleCount(CHANNELS_BATCH_SIZE);
        setChannelsUnavailable(Boolean(res.unavailable));
      })
      .catch(() => {
        if (cancelled) return;
        setChannels([]);
        setChannelsUnavailable(true);
      })
      .finally(() => { if (!cancelled) setLoadingChannels(false); });
    return () => { cancelled = true; };
  }, [tab, debouncedQuery, selectedGenre, reloadTick]);

  // Load events
  useEffect(() => {
    let cancelled = false;
    setLoadingEvents(true);
    getLiveEvents({
      sport: selectedSport || undefined,
      status: liveOnly ? 'live' : undefined,
      q: tab === 'events' && debouncedQuery ? debouncedQuery : undefined,
    })
      .then((res) => {
        if (cancelled) return;
        setEvents(res.items);
        setEventsUnavailable(Boolean(res.unavailable));
      })
      .catch(() => {
        if (cancelled) return;
        setEvents([]);
        setEventsUnavailable(true);
      })
      .finally(() => { if (!cancelled) setLoadingEvents(false); });
    return () => { cancelled = true; };
  }, [tab, debouncedQuery, selectedSport, liveOnly, reloadTick]);

  const liveEventsCount = useMemo(() => events.filter((e) => e.status === 'live').length, [events]);
  const visibleChannels = useMemo(() => channels.slice(0, visibleCount), [channels, visibleCount]);
  const remainingChannels = Math.max(0, channels.length - visibleChannels.length);

  // Move focus directly to the first newly revealed channel after activating "Carregar mais canais"
  useEffect(() => {
    const targetIdx = focusNextIndexRef.current;
    if (targetIdx === null) return;
    const cards = gridRef.current?.querySelectorAll<HTMLButtonElement>('.live-channel-card');
    const nextCard = cards?.[targetIdx];
    if (nextCard) {
      focusNextIndexRef.current = null;
      nextCard.focus({ preventScroll: true });
      nextCard.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'auto' });
    }
  }, [visibleChannels.length]);

  const handleLoadMoreChannels = () => {
    focusNextIndexRef.current = visibleChannels.length;
    setVisibleCount((prev) => Math.min(channels.length, prev + CHANNELS_BATCH_SIZE));
  };

  // Progressively load next batch of channels on scroll (desktop/mobile; TV uses explicit button for predictable D-Pad focus)
  useEffect(() => {
    if (isTV || tab !== 'channels' || remainingChannels === 0) return;
    const el = loadMoreRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((prev) => Math.min(channels.length, prev + CHANNELS_BATCH_SIZE));
        }
      },
      { rootMargin: '320px 0px', threshold: 0.01 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isTV, tab, remainingChannels, channels.length]);

  const playChannel = (channel: LiveChannel) => {
    openPlayer({
      streamUrl: channel.streamUrl,
      movieId: 0,
      movieTitle: channel.name,
      mediaType: 'channel',
      subtitle: channel.category,
    });
  };

  const playEvent = (event: LiveEvent) => {
    const subtitle = [event.competition, event.sport, event.startTime].filter(Boolean).join(' · ');
    openPlayer({
      streamUrl: event.playEventUrl,
      movieId: 0,
      movieTitle: event.title,
      mediaType: 'event',
      subtitle,
    });
  };

  return (
    <main ref={pageRef} className="live-tv-page section-container">
      <header className="live-tv-header">
        <div>
          <p className="eyebrow flex items-center gap-2">
            <span className="live-dot is-broadcast" aria-hidden="true" /> Transmissão ao vivo
          </p>
          <h1 className="page-title">TV ao Vivo</h1>
          <p className="text-sm text-white/65 mt-1">
            Canais abertos, esportes, notícias e eventos em tempo real.
          </p>
        </div>

        <button
          type="button"
          className="glass-button"
          onClick={() => {
            invalidateLiveChannelsCache();
            setReloadTick((n) => n + 1);
          }}
          aria-label="Atualizar programação ao vivo"
        >
          <RefreshCw size={16} aria-hidden="true" /> Atualizar
        </button>
      </header>

      {/* Tabs + Search */}
      <div className="live-tv-toolbar" data-tv-row="live-tabs">
        <div className="live-tab-group" role="tablist" aria-label="Seções de TV ao Vivo">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'channels'}
            className={`live-tab-btn${tab === 'channels' ? ' active' : ''}`}
            onClick={() => setTab('channels')}
          >
            <Tv size={17} aria-hidden="true" />
            <span>Canais</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'events'}
            className={`live-tab-btn${tab === 'events' ? ' active' : ''}`}
            onClick={() => setTab('events')}
          >
            <Trophy size={17} aria-hidden="true" />
            <span>Eventos ao Vivo</span>
            {liveEventsCount > 0 && (
              <span className="live-tab-count" aria-label={`${liveEventsCount} ao vivo agora`}>
                {liveEventsCount}
              </span>
            )}
          </button>
        </div>

        <div className="live-search-wrap">
          <Search size={16} className="live-search-icon" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tab === 'channels' ? 'Buscar canal…' : 'Buscar jogo ou campeonato…'}
            aria-label={tab === 'channels' ? 'Buscar canal' : 'Buscar evento ao vivo'}
            className="live-search-input"
          />
          {query && (
            <button
              type="button"
              className="live-search-clear"
              aria-label="Limpar busca"
              onClick={() => setQuery('')}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Channels Panel */}
      {tab === 'channels' && (
        <section aria-label="Canais ao vivo">
          {channelCategories.length > 0 && (
            <div className="live-filter-row" data-tv-row="live-categories" role="group" aria-label="Categorias de canais">
              <button
                type="button"
                className={`live-chip${selectedGenre === '' ? ' active' : ''}`}
                aria-pressed={selectedGenre === ''}
                onClick={() => setSelectedGenre('')}
              >
                Todos
              </button>
              {channelCategories.map((cat) => {
                const active = selectedGenre.toLowerCase() === cat.name.toLowerCase();
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`live-chip${active ? ' active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setSelectedGenre(active ? '' : cat.name)}
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>
          )}

          {loadingChannels ? (
            <div className="live-grid" aria-busy="true" aria-label="Carregando canais">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="live-card-skeleton skeleton" />
              ))}
            </div>
          ) : channels.length === 0 ? (
            <div className="live-empty glass-card">
              <Radio size={28} className="text-white/50" aria-hidden="true" />
              <h2>{channelsUnavailable ? 'Programação temporariamente indisponível' : 'Nenhum canal encontrado'}</h2>
              <p>
                {channelsUnavailable
                  ? 'Não foi possível carregar os canais agora. Tente atualizar em alguns instantes.'
                  : 'Tente outro termo de busca ou limpe os filtros selecionados.'}
              </p>
              {channelsUnavailable ? (
                <button
                  type="button"
                  className="glass-button primary"
                  onClick={() => {
                    invalidateLiveChannelsCache();
                    setReloadTick((n) => n + 1);
                  }}
                >
                  <RefreshCw size={15} aria-hidden="true" /> Tentar novamente
                </button>
              ) : (selectedGenre || query) ? (
                <button
                  type="button"
                  className="glass-button"
                  onClick={() => { setSelectedGenre(''); setQuery(''); }}
                >
                  Limpar filtros
                </button>
              ) : null}
            </div>
          ) : (
            <>
              <div ref={gridRef} className="live-grid" data-tv-row="live-channels-grid">
                {visibleChannels.map((channel) => (
                  <button
                    key={channel.id}
                    type="button"
                    className="live-channel-card"
                    onClick={() => playChannel(channel)}
                    onMouseEnter={prefetchHls}
                    onFocus={prefetchHls}
                    aria-label={`Assistir ${channel.name}`}
                  >
                    <ChannelLogo logo={channel.logo} name={channel.name} />
                    <div className="live-channel-meta">
                      <span className="live-channel-name">{channel.name}</span>
                      <span className="live-channel-cat">{channel.category}</span>
                    </div>
                    <span className="live-play-pill" aria-hidden="true">
                      <Play size={14} fill="currentColor" /> Assistir
                    </span>
                  </button>
                ))}
              </div>
              {remainingChannels > 0 && (
                <div className="load-more-row">
                  <button
                    type="button"
                    className="glass-button"
                    onClick={handleLoadMoreChannels}
                  >
                    Carregar mais canais ({remainingChannels} restantes)
                  </button>
                </div>
              )}
              <div ref={loadMoreRef} className="catalog-sentinel" aria-hidden="true" />
            </>
          )}
        </section>
      )}

      {/* Events Panel */}
      {tab === 'events' && (
        <section aria-label="Eventos ao vivo">
          {!(eventsUnavailable && !loadingEvents && events.length === 0) && (
            <div className="live-filter-row" data-tv-row="live-event-categories" role="group" aria-label="Filtros de eventos">
              <button
                type="button"
                className={`live-chip${liveOnly ? ' active' : ''}`}
                aria-pressed={liveOnly}
                onClick={() => setLiveOnly((v) => !v)}
              >
                <span className="live-dot is-broadcast" aria-hidden="true" /> Ao vivo agora
              </button>
              <button
                type="button"
                className={`live-chip${selectedSport === '' ? ' active' : ''}`}
                aria-pressed={selectedSport === ''}
                onClick={() => setSelectedSport('')}
              >
                Todos os esportes
              </button>
              {eventCategories.map((cat) => {
                const active = selectedSport.toLowerCase() === cat.name.toLowerCase();
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`live-chip${active ? ' active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setSelectedSport(active ? '' : cat.name)}
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>
          )}

          {loadingEvents ? (
            <div className="live-events-grid" aria-busy="true" aria-label="Carregando eventos">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="live-event-skeleton skeleton" />
              ))}
            </div>
          ) : events.length === 0 ? (
            <div className="live-empty glass-card">
              <Trophy size={28} className="text-white/50" aria-hidden="true" />
              <h2>{eventsUnavailable ? 'Eventos temporariamente indisponíveis' : 'Nenhum evento encontrado'}</h2>
              <p>
                {eventsUnavailable
                  ? 'Não foi possível carregar os eventos esportivos agora. Tente novamente em instantes.'
                  : 'Nenhum evento corresponde aos filtros selecionados no momento.'}
              </p>
              {eventsUnavailable ? (
                <button
                  type="button"
                  className="glass-button primary"
                  onClick={() => setReloadTick((n) => n + 1)}
                >
                  <RefreshCw size={15} aria-hidden="true" /> Tentar novamente
                </button>
              ) : (selectedSport || liveOnly || query) ? (
                <button
                  type="button"
                  className="glass-button"
                  onClick={() => { setSelectedSport(''); setLiveOnly(false); setQuery(''); }}
                >
                  Limpar filtros
                </button>
              ) : null}
            </div>
          ) : (
            <div className="live-events-grid" data-tv-row="live-events-grid">
              {events.map((event) => {
                const isLiveNow = event.status === 'live';
                return (
                  <article key={event.id} className={`live-event-card${isLiveNow ? ' is-live' : ''}`}>
                    <div className="live-event-top">
                      <div className="live-event-comp">
                        {event.competitionLogo && (
                          <img
                            src={event.competitionLogo}
                            alt=""
                            className="live-comp-logo"
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        )}
                        <span>{event.competition || event.sport}</span>
                      </div>
                      {isLiveNow ? (
                        <span className="live-badge-pill">
                          <span className="live-dot is-broadcast" aria-hidden="true" /> Ao vivo
                        </span>
                      ) : event.startTime ? (
                        <span className="live-time-pill">
                          <Clock size={12} aria-hidden="true" /> {event.startTime}
                        </span>
                      ) : null}
                    </div>

                    <div className="live-event-body">
                      {event.eventLogo && (
                        <img
                          src={event.eventLogo}
                          alt=""
                          className="live-event-logo"
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={(e) => { e.currentTarget.style.display = 'none'; }}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="live-event-title">{event.title}</h3>
                        <p className="live-event-sub">
                          {[event.sport, event.startTime && isLiveNow ? `Início ${event.startTime}` : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>

                    <div className="live-event-actions">
                      <button
                        type="button"
                        className={`glass-button${isLiveNow ? ' primary' : ''} w-full justify-center`}
                        onClick={() => playEvent(event)}
                        onMouseEnter={prefetchHls}
                        onFocus={prefetchHls}
                      >
                        <Play size={16} fill="currentColor" aria-hidden="true" />
                        Assistir
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
