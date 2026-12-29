import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Maximize, Minimize, ListVideo, SkipForward, ChevronDown, Play } from 'lucide-react';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useLibraryStore } from '../../store/useLibraryStore';
import { getSeriesDetails, getSeriesSeasonDetails } from '../../services/movieService';
import { enterFullscreen, leaveFullscreen, fullscreenElement } from '../../player/fullscreen';
import { sanitizeLiveEmbedUrl } from '../../player/policy';
import { useTVMode } from '../../hooks/useTVMode';
import { NativeVideoPlayer } from './NativeVideoPlayer';
import type { Season, Episode } from '../../types/movie';

export function PlayerModal() {
  const {
    isOpen,
    streamUrl,
    movieId,
    movieTitle,
    posterPath,
    backdropPath,
    mediaType,
    episodeInfo,
    subtitle,
    closePlayer,
    updateEpisode,
  } = usePlayerStore();

  const recordWatch = useLibraryStore((s) => s.recordWatch);
  const getLastEpisode = useLibraryStore((s) => s.getLastEpisode);
  const { isTV } = useTVMode();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cssExpanded, setCssExpanded] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);

  // Series continuity + quick episode drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);

  const isLive = mediaType === 'channel' || mediaType === 'event';
  const safeLiveStreamUrl = isLive ? sanitizeLiveEmbedUrl(streamUrl) : null;

  // Synchronously derive initial series episode so NativeVideoPlayer NEVER resolves S01E01 before continuity loads
  const fallbackLastEp = isOpen && movieId && mediaType === 'tv' && !episodeInfo ? getLastEpisode(movieId) : null;
  const activeSeason = mediaType === 'tv' ? (episodeInfo?.season ?? fallbackLastEp?.season ?? 1) : undefined;
  const activeEpisode = mediaType === 'tv' ? (episodeInfo?.episode ?? fallbackLastEp?.episode ?? 1) : undefined;
  const activeEpisodeName = mediaType === 'tv' ? (episodeInfo?.name || fallbackLastEp?.name || '') : undefined;
  const baseTitle = isLive ? movieTitle : movieTitle.replace(/\s+[ST]\d{1,2}E\d{1,2}$/i, '').trim();
  const displayTitle =
    mediaType === 'tv' && activeSeason !== undefined && activeEpisode !== undefined
      ? `${baseTitle} S${String(activeSeason).padStart(2, '0')}E${String(activeEpisode).padStart(2, '0')}`
      : movieTitle;

  // Keep store episodeInfo & selectedSeason synchronized without causing duplicate stream resolution
  useEffect(() => {
    if (!isOpen || !movieId || mediaType !== 'tv') return;
    if (episodeInfo) {
      setSelectedSeason(episodeInfo.season);
      return;
    }
    const last = getLastEpisode(movieId);
    const initialSeason = last?.season ?? 1;
    const initialEpisode = last?.episode ?? 1;
    setSelectedSeason(initialSeason);
    updateEpisode({
      season: initialSeason,
      episode: initialEpisode,
      name: last?.name || '',
      still_path: null,
    });
  }, [isOpen, movieId, mediaType, episodeInfo, getLastEpisode, updateEpisode]);

  // Inform Android TV native bridge when player modal opens/closes and wire Back / native close callbacks
  useEffect(() => {
    if (!isOpen) return;
    const bridge = window.KKMoviesTV;
    bridge?.setPlayerActive(true, displayTitle, isLive);
    if (bridge) {
      bridge.onNativePlayerClosed = (reason) => {
        if (reason === 'user') closePlayer();
      };
      bridge.onBackPressed = () => {
        closePlayer();
      };
    }
    let focusTimer: number | undefined;
    if (isTV) {
      focusTimer = window.setTimeout(() => {
        dialogRef.current?.querySelector<HTMLButtonElement>('.player-toolbar button')?.focus();
      }, 200);
    }
    return () => {
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      if (bridge) {
        bridge.onNativePlayerClosed = undefined;
        bridge.onBackPressed = undefined;
        bridge.setPlayerActive(false, '', false);
      }
    };
  }, [isOpen, displayTitle, isLive, isTV, closePlayer]);

  // Record watch history without full-page reload (movies & series only)
  useEffect(() => {
    if (!isOpen || !movieId || isLive) return;
    recordWatch({
      id: movieId,
      type: mediaType,
      title: baseTitle,
      posterPath: posterPath || null,
      backdropPath: backdropPath || null,
      season: activeSeason,
      episode: activeEpisode,
      episodeName: mediaType === 'tv' ? episodeInfo?.name : undefined,
    });
  }, [isOpen, movieId, isLive, mediaType, baseTitle, posterPath, backdropPath, activeSeason, activeEpisode, episodeInfo?.name, recordWatch]);

  // Load seasons for quick selector when playing a series
  useEffect(() => {
    if (!isOpen || !movieId || mediaType !== 'tv') {
      setSeasons([]);
      setEpisodes([]);
      return;
    }
    let cancelled = false;
    getSeriesDetails(movieId)
      .then((data: { seasons?: Season[] }) => {
        if (cancelled) return;
        const valid = (data.seasons || []).filter((s) => s.season_number > 0 || s.episode_count > 0);
        setSeasons(valid);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isOpen, movieId, mediaType]);

  // Load episodes of selected season
  useEffect(() => {
    if (!isOpen || !movieId || mediaType !== 'tv') return;
    let cancelled = false;
    setLoadingEpisodes(true);
    getSeriesSeasonDetails(movieId, selectedSeason)
      .then((data: { episodes?: Episode[] }) => {
        if (!cancelled) setEpisodes(data.episodes || []);
      })
      .catch(() => { if (!cancelled) setEpisodes([]); })
      .finally(() => { if (!cancelled) setLoadingEpisodes(false); });
    return () => { cancelled = true; };
  }, [isOpen, movieId, mediaType, selectedSeason]);

  // Modal lifecycle (preserves SPA state, memCache & scroll position)
  useEffect(() => {
    if (!isOpen) return;
    setDrawerOpen(false);
    setCssExpanded(false);
    setControlsVisible(true);
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
    if (isTV) {
      requestAnimationFrame(() => el?.querySelector<HTMLElement>('button')?.focus());
    }
    return () => {
      setCssExpanded(false);
      if (fullscreenElement()) void leaveFullscreen();
      if (el?.open) el.close();
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [isOpen, isTV]);

  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(fullscreenElement()));
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  const expanded = isFullscreen || cssExpanded;

  const handleClose = useCallback(() => {
    if (drawerOpen) {
      setDrawerOpen(false);
      return;
    }
    if (cssExpanded) {
      setCssExpanded(false);
      return;
    }
    if (fullscreenElement()) {
      void leaveFullscreen();
      return;
    }
    closePlayer();
  }, [drawerOpen, cssExpanded, closePlayer]);

  const toggleFullscreen = useCallback(async () => {
    if (expanded) {
      setCssExpanded(false);
      if (fullscreenElement()) await leaveFullscreen();
      return;
    }
    const target = dialogRef.current;
    if (!target) {
      setCssExpanded(true);
      return;
    }
    const entered = await enterFullscreen(target);
    if (!entered) {
      setCssExpanded(true);
    }
  }, [expanded]);

  if (!isOpen || (!movieId && !isLive) || (isLive && !safeLiveStreamUrl)) return null;

  const currentEpIdx = episodes.findIndex((e) => e.episode_number === activeEpisode && e.season_number === activeSeason);
  const nextEpisode = currentEpIdx >= 0 && currentEpIdx + 1 < episodes.length ? episodes[currentEpIdx + 1] : null;

  const selectEpisode = (ep: Episode) => {
    updateEpisode({
      season: ep.season_number,
      episode: ep.episode_number,
      name: ep.name,
      still_path: ep.still_path,
    });
    setDrawerOpen(false);
  };

  const floatingToolbar = expanded && !isTV;
  const toolbarHidden = floatingToolbar && !controlsVisible && !drawerOpen;

  return createPortal(
    <dialog
      ref={dialogRef}
      className={`cinema-player kkm-cinema-modal${expanded ? ' kkm-player-expanded' : ''}${floatingToolbar ? ' kkm-floating-chrome' : ''}${toolbarHidden ? ' kkm-chrome-hidden' : ''}`}
      aria-labelledby="playback-title"
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
    >
      <div className="kkm-modal-shell">
        <header className="player-toolbar" data-tv-row="player-toolbar">
          <div className="min-w-0">
            <p className="eyebrow flex items-center gap-2">
              {isLive ? (
                <>
                  <span className="live-badge-pill">
                    <span className="live-dot is-broadcast" aria-hidden="true" /> Ao vivo
                  </span>
                  <span>{mediaType === 'channel' ? 'Canal' : 'Evento'}</span>
                </>
              ) : (
                <>
                  {mediaType === 'tv' ? 'Série' : 'Filme'}
                  {activeSeason !== undefined && activeEpisode !== undefined
                    ? ` · S${String(activeSeason).padStart(2, '0')}E${String(activeEpisode).padStart(2, '0')}`
                    : ''}
                </>
              )}
            </p>
            <h2 id="playback-title" className="truncate text-lg font-semibold">
              {displayTitle}
            </h2>
            {(episodeInfo?.name || subtitle) && (
              <p className="text-xs text-white/60 truncate">{episodeInfo?.name || subtitle}</p>
            )}
          </div>

          <div className="kkm-toolbar-actions">
            {isTV && (
              <button
                type="button"
                className="glass-button primary kkm-toolbar-btn"
                onClick={() => {
                  window.KKMoviesTV?.tapCenter();
                  const frame = dialogRef.current?.querySelector<HTMLIFrameElement>('iframe.kkm-player-iframe');
                  if (frame) {
                    frame.focus();
                  } else {
                    const video = dialogRef.current?.querySelector<HTMLVideoElement>('video');
                    if (video) {
                      if (video.paused) void video.play().catch(() => {});
                      else video.pause();
                    }
                  }
                }}
              >
                <Play size={15} fill="currentColor" aria-hidden="true" />
                <span>Dar Play / Pausar</span>
              </button>
            )}
            {mediaType === 'tv' && nextEpisode && (
              <button
                type="button"
                className="glass-button kkm-toolbar-btn"
                onClick={() => selectEpisode(nextEpisode)}
              >
                <SkipForward size={16} aria-hidden="true" />
                <span>Próximo E{String(nextEpisode.episode_number).padStart(2, '0')}</span>
              </button>
            )}
            {mediaType === 'tv' && seasons.length > 0 && (
              <button
                type="button"
                className={`glass-button kkm-toolbar-btn${drawerOpen ? ' is-active' : ''}`}
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen((v) => !v)}
              >
                <ListVideo size={16} aria-hidden="true" />
                <span>Episódios</span>
              </button>
            )}
            <button
              type="button"
              className="glass-icon-btn"
              aria-label={expanded ? 'Sair da tela cheia' : 'Tela cheia'}
              aria-pressed={expanded}
              onClick={() => void toggleFullscreen()}
            >
              {expanded ? <Minimize size={19} /> : <Maximize size={19} />}
            </button>
            <button
              type="button"
              className={isTV ? 'glass-button kkm-toolbar-btn' : 'glass-icon-btn'}
              aria-label="Fechar player"
              onClick={closePlayer}
            >
              <X size={isTV ? 16 : 20} aria-hidden="true" />
              {isTV && <span>Fechar</span>}
            </button>
          </div>
        </header>

        <div className="kkm-modal-body">
          <NativeVideoPlayer
            movieId={movieId ?? 0}
            mediaType={mediaType}
            liveUrl={isLive ? safeLiveStreamUrl ?? undefined : undefined}
            title={baseTitle}
            posterPath={posterPath}
            backdropPath={backdropPath}
            season={activeSeason}
            episode={activeEpisode}
            episodeName={activeEpisodeName}
            onBack={handleClose}
            containerRef={dialogRef}
            isExpanded={expanded}
            onToggleExpand={toggleFullscreen}
            onControlsVisibilityChange={setControlsVisible}
            nextEpisode={
              nextEpisode
                ? {
                    season: nextEpisode.season_number,
                    episode: nextEpisode.episode_number,
                    name: nextEpisode.name,
                  }
                : null
            }
            onPlayNextEpisode={nextEpisode ? () => selectEpisode(nextEpisode) : undefined}
          />

          {mediaType === 'tv' && drawerOpen && (
            <aside className="kkm-episode-drawer" aria-label="Selecionar temporada e episódio">
              <div className="kkm-drawer-head">
                <div className="relative flex-1">
                  <select
                    aria-label="Selecionar temporada"
                    value={selectedSeason}
                    onChange={(e) => setSelectedSeason(Number(e.target.value))}
                    className="kkm-season-select"
                  >
                    {seasons.map((s) => (
                      <option key={s.season_number} value={s.season_number}>
                        {s.name || `Temporada ${s.season_number}`}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} className="kkm-select-icon" aria-hidden="true" />
                </div>
                <button
                  type="button"
                  className="glass-icon-btn"
                  aria-label="Fechar lista de episódios"
                  onClick={() => setDrawerOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>

              <div className="kkm-drawer-list" data-tv-row="player-episodes">
                {loadingEpisodes ? (
                  <p className="text-sm text-white/60 p-4">Carregando episódios…</p>
                ) : (
                  episodes.map((ep) => {
                    const isCurrent = ep.season_number === activeSeason && ep.episode_number === activeEpisode;
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        className={`kkm-drawer-ep ${isCurrent ? 'active' : ''}`}
                        onClick={() => selectEpisode(ep)}
                      >
                        <span className="kkm-ep-num">E{String(ep.episode_number).padStart(2, '0')}</span>
                        <span className="kkm-ep-info">
                          <strong>{ep.name || `Episódio ${ep.episode_number}`}</strong>
                          {ep.runtime > 0 && <small>{ep.runtime} min</small>}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
