import { useCallback, useEffect, useRef, useState } from 'react';
import type HlsType from 'hls.js';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Subtitles,
  Maximize,
  Minimize,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react';
import { resolvePlayerSource, type ResolvedPlayerSource } from '../../services/movieService';
import { progressService, preferencesService } from '../../services/storageService';
import { useLibraryStore } from '../../store/useLibraryStore';
import { PLAYER_PERMISSIONS, embedUrl, sanitizeLiveEmbedUrl } from '../../player/policy';
import { enterFullscreen, enterVideoFullscreen, leaveFullscreen, fullscreenElement } from '../../player/fullscreen';
import { remoteKey } from '../../tv/navigation';
import './player.css';

export interface NativeVideoPlayerProps {
  movieId: number;
  mediaType: 'movie' | 'tv' | 'channel' | 'event';
  liveUrl?: string;
  title: string;
  posterPath?: string;
  backdropPath?: string;
  season?: number;
  episode?: number;
  episodeName?: string;
  onBack?: () => void;
  containerRef?: React.RefObject<HTMLElement>;
  isExpanded?: boolean;
  onToggleExpand?: () => void | Promise<void>;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function NativeVideoPlayer({
  movieId,
  mediaType,
  liveUrl,
  title,
  posterPath,
  backdropPath,
  season,
  episode,
  episodeName,
  onBack,
  containerRef,
  isExpanded,
  onToggleExpand,
}: NativeVideoPlayerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const hideTimer = useRef<number | null>(null);
  const lastSavedAt = useRef(0);

  const saveProgress = useLibraryStore((s) => s.saveProgress);

  const [source, setSource] = useState<ResolvedPlayerSource | null>(null);
  const [layer, setLayer] = useState<'resolving' | 'native' | 'proxy' | 'direct'>('resolving');
  const [revision, setRevision] = useState(0);
  const [frameLoaded, setFrameLoaded] = useState(false);

  // Native video states
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(() => preferencesService.get().volume);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  volumeRef.current = volume;
  mutedRef.current = muted;
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cssExpanded, setCssExpanded] = useState(false);
  const [audioTracks, setAudioTracks] = useState<Array<{ id: number; name: string }>>([]);
  const [currentAudio, setCurrentAudio] = useState(-1);
  const [activeSubtitle, setActiveSubtitle] = useState(-1);
  const [trackMenuOpen, setTrackMenuOpen] = useState(false);

  const isLive = mediaType === 'channel' || mediaType === 'event';
  const safeLiveUrl = isLive ? sanitizeLiveEmbedUrl(liveUrl) : null;

  const directFallbackUrl = isLive
    ? safeLiveUrl || ''
    : embedUrl({
        id: movieId,
        type: mediaType,
        season: mediaType === 'tv' ? season : undefined,
        episode: mediaType === 'tv' ? episode : undefined,
      });

  // Persist real playback progress (movies & series only)
  const persistPosition = useCallback(
    (force = false) => {
      if (isLive) return;
      const video = videoRef.current;
      if (!video || !Number.isFinite(video.duration) || video.duration <= 10) return;
      const now = Date.now();
      if (!force && now - lastSavedAt.current < 5000) return;
      lastSavedAt.current = now;
      saveProgress(movieId, video.currentTime, video.duration, {
        type: mediaType,
        title,
        posterPath: posterPath ?? null,
        backdropPath: backdropPath ?? null,
        season,
        episode,
        episodeName,
      });
    },
    [isLive, movieId, mediaType, title, posterPath, backdropPath, season, episode, episodeName, saveProgress],
  );

  // Layer 1 resolution -> fallback to Layer 2 sanitized proxy
  useEffect(() => {
    let cancelled = false;
    setLayer('resolving');
    setFrameLoaded(false);
    setAudioTracks([]);
    setActiveSubtitle(-1);
    setTrackMenuOpen(false);

    if (isLive && !safeLiveUrl) {
      setSource(null);
      setLayer('direct');
      return () => {
        cancelled = true;
      };
    }

    resolvePlayerSource(mediaType, movieId, season, episode, safeLiveUrl ?? liveUrl)
      .then((resolved) => {
        if (cancelled) return;
        const normalizedDirect = isLive
          ? sanitizeLiveEmbedUrl(resolved.directUrl) || directFallbackUrl
          : resolved.directUrl || directFallbackUrl;
        setSource({ ...resolved, directUrl: normalizedDirect });
        if (resolved.mode === 'hls' || resolved.mode === 'mp4') {
          if (typeof window !== 'undefined' && window.KKMoviesTV?.openNativePlayer) {
            window.KKMoviesTV.openNativePlayer(
              resolved.streamUrl,
              title,
              isLive,
              normalizedDirect.split('#')[0],
            );
            setLayer('direct');
          } else {
            setLayer('native');
          }
        } else if (resolved.mode === 'proxy') {
          setLayer('proxy');
        } else {
          setLayer('direct');
        }
      })
      .catch(() => {
        if (cancelled) return;
        setSource({
          mode: 'direct',
          streamUrl: directFallbackUrl,
          proxyUrl: '',
          directUrl: directFallbackUrl,
          subtitles: [],
          server: 'warezcdn',
        });
        setLayer('direct');
      });

    return () => {
      cancelled = true;
    };
  }, [isLive, safeLiveUrl, movieId, mediaType, title, liveUrl, season, episode, revision, directFallbackUrl]);

  // Attach HLS.js (dynamically imported only when needed) or native video when in Layer 1 ('native')
  useEffect(() => {
    if (layer !== 'native' || !source || !videoRef.current) return;
    let cancelled = false;
    const video = videoRef.current;
    const saved = progressService.get(movieId, season, episode);
    const resumeAt = saved && saved.duration > 30 && saved.position / saved.duration < 0.95 ? saved.position : 0;

    const applyResumeAndPlay = () => {
      if (cancelled) return;
      if (resumeAt > 5 && Number.isFinite(video.duration) && resumeAt < video.duration - 10) {
        video.currentTime = resumeAt;
      }
      video.volume = volumeRef.current;
      video.muted = mutedRef.current;
      video.play().catch(() => {});
    };

    const fallbackFromNative = () => {
      if (cancelled) return;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setLayer(source.proxyUrl ? 'proxy' : 'direct');
    };

    if (source.mode === 'hls') {
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = source.streamUrl;
        video.addEventListener('loadedmetadata', applyResumeAndPlay, { once: true });
      } else {
        import('hls.js')
          .then(({ default: Hls }) => {
            if (cancelled) return;
            if (!Hls.isSupported()) {
              fallbackFromNative();
              return;
            }
            const hls = new Hls({
              enableWorker: true,
              lowLatencyMode: false,
              backBufferLength: 60,
            });
            hlsRef.current = hls;
            hls.loadSource(source.streamUrl);
            hls.attachMedia(video);
            hls.on(Hls.Events.MANIFEST_PARSED, () => {
              setAudioTracks(hls.audioTracks.map((t, idx) => ({ id: idx, name: t.name || t.lang || `Áudio ${idx + 1}` })));
              setCurrentAudio(hls.audioTrack);
              applyResumeAndPlay();
            });
            hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
              setAudioTracks(hls.audioTracks.map((t, idx) => ({ id: idx, name: t.name || t.lang || `Áudio ${idx + 1}` })));
              setCurrentAudio(hls.audioTrack);
            });
            hls.on(Hls.Events.ERROR, (_ev, data) => {
              if (data.fatal) {
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                  hls.recoverMediaError();
                } else {
                  fallbackFromNative();
                }
              }
            });
          })
          .catch(() => fallbackFromNative());
      }
    } else if (source.mode === 'mp4') {
      video.src = source.streamUrl;
      video.addEventListener('loadedmetadata', applyResumeAndPlay, { once: true });
    }

    return () => {
      cancelled = true;
      persistPosition(true);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute('src');
      video.load();
    };
  }, [layer, source, movieId, season, episode, persistPosition]);

  // Listen for Back key forwarded from Layer 2 proxied iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'kkm-player-back') {
        if (fullscreenElement()) {
          void leaveFullscreen();
        } else {
          onBack?.();
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onBack]);

  // Fullscreen sync
  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(fullscreenElement()));
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && !trackMenuOpen) {
        setControlsVisible(false);
      }
    }, 3500);
  }, [trackMenuOpen]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else {
      v.pause();
      persistPosition(true);
    }
    revealControls();
  }, [persistPosition, revealControls]);

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration)) return;
      v.currentTime = Math.min(Math.max(0, v.currentTime + delta), v.duration);
      setCurrentTime(v.currentTime);
      revealControls();
    },
    [revealControls],
  );

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    revealControls();
  }, [revealControls]);

  const effectiveExpanded = isExpanded ?? (isFullscreen || cssExpanded);

  const toggleFullscreen = useCallback(async () => {
    if (onToggleExpand) {
      await onToggleExpand();
      return;
    }
    if (effectiveExpanded) {
      setCssExpanded(false);
      if (fullscreenElement()) await leaveFullscreen();
      return;
    }
    const target = containerRef?.current || stageRef.current;
    if (!target) {
      setCssExpanded(true);
      return;
    }
    const ok = await enterFullscreen(target);
    if (!ok) {
      const videoOk = videoRef.current ? enterVideoFullscreen(videoRef.current) : false;
      if (!videoOk) setCssExpanded(true);
    }
  }, [containerRef, onToggleExpand, effectiveExpanded]);

  // Remote & keyboard media keys for Layer 1 native player
  useEffect(() => {
    if (layer !== 'native') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const k = remoteKey(event.key, event.keyCode);
      if (k === 'MediaPlayPause' || (event.key === ' ' && !(event.target as HTMLElement)?.matches('button, input, select'))) {
        event.preventDefault();
        togglePlay();
      } else if (k === 'MediaPlay') {
        event.preventDefault();
        videoRef.current?.play().catch(() => {});
        revealControls();
      } else if (k === 'MediaPause') {
        event.preventDefault();
        videoRef.current?.pause();
        persistPosition(true);
        revealControls();
      } else if (k === 'MediaStop') {
        event.preventDefault();
        videoRef.current?.pause();
        persistPosition(true);
        onBack?.();
      } else if (k === 'MediaFastForward') {
        event.preventDefault();
        seekBy(10);
      } else if (k === 'MediaRewind') {
        event.preventDefault();
        seekBy(-10);
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        void toggleFullscreen();
      } else if (event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [layer, togglePlay, seekBy, toggleFullscreen, toggleMute, persistPosition, revealControls, onBack]);

  const selectSubtitle = (index: number) => {
    const v = videoRef.current;
    if (!v) return;
    for (let i = 0; i < v.textTracks.length; i++) {
      v.textTracks[i].mode = i === index ? 'showing' : 'hidden';
    }
    setActiveSubtitle(index);
    setTrackMenuOpen(false);
  };

  const selectAudio = (index: number) => {
    if (hlsRef.current) {
      hlsRef.current.audioTrack = index;
      setCurrentAudio(index);
    }
    setTrackMenuOpen(false);
  };

  const iframeSrc = layer === 'proxy' ? source?.proxyUrl || directFallbackUrl : source?.directUrl || directFallbackUrl;

  return (
    <div
      ref={stageRef}
      className={`kkm-player-stage${!onToggleExpand && cssExpanded ? ' kkm-player-expanded' : ''}`}
      onMouseMove={revealControls}
      onTouchStart={revealControls}
    >
      {layer === 'resolving' && (
        <div className="kkm-player-status" role="status">
          <LoaderCircle size={34} className="spin" aria-hidden="true" />
          <strong>Preparando reprodução…</strong>
          <span>Carregando seu vídeo em alta definição.</span>
        </div>
      )}

      {layer === 'native' && source && (
        <div className="kkm-native-wrap">
          <video
            ref={videoRef}
            className="kkm-native-video"
            playsInline
            crossOrigin={source.subtitles.length > 0 ? 'anonymous' : undefined}
            onClick={togglePlay}
            onPlay={() => { setPlaying(true); setBuffering(false); }}
            onPause={() => { setPlaying(false); persistPosition(true); }}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            onTimeUpdate={() => {
              if (!videoRef.current) return;
              setCurrentTime(videoRef.current.currentTime);
              persistPosition(false);
            }}
            onLoadedMetadata={() => {
              if (!videoRef.current) return;
              setDuration(videoRef.current.duration || 0);
            }}
            onError={() => setLayer(source.proxyUrl ? 'proxy' : 'direct')}
          >
            {source.subtitles.map((track, idx) => (
              <track
                key={track.src}
                kind="subtitles"
                label={track.label}
                srcLang={track.lang}
                src={track.src}
                default={idx === activeSubtitle}
              />
            ))}
          </video>

          {buffering && (
            <div className="kkm-player-buffering" aria-label="Carregando vídeo">
              <LoaderCircle size={38} className="spin" />
            </div>
          )}

          <div className={`kkm-native-controls ${controlsVisible ? 'visible' : ''}`}>
            <div className="kkm-progress-row">
              <span className="kkm-time">{formatTime(currentTime)}</span>
              <input
                type="range"
                className="kkm-scrub"
                aria-label="Linha do tempo"
                min={0}
                max={duration || 100}
                step={1}
                value={currentTime}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (videoRef.current) videoRef.current.currentTime = val;
                  setCurrentTime(val);
                }}
              />
              <span className="kkm-time">{formatTime(duration)}</span>
            </div>

            <div className="kkm-controls-bar" data-tv-row="player-controls">
              <div className="kkm-controls-group">
                <button type="button" className="glass-icon-btn" onClick={togglePlay} aria-label={playing ? 'Pausar' : 'Reproduzir'}>
                  {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
                </button>
                <button type="button" className="glass-icon-btn" onClick={() => seekBy(-10)} aria-label="Voltar 10 segundos">
                  <RotateCcw size={18} />
                </button>
                <button type="button" className="glass-icon-btn" onClick={() => seekBy(10)} aria-label="Avançar 10 segundos">
                  <RotateCw size={18} />
                </button>
                <button type="button" className="glass-icon-btn" onClick={toggleMute} aria-label={muted ? 'Ativar som' : 'Silenciar'}>
                  {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
                <input
                  type="range"
                  className="kkm-volume"
                  aria-label="Volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setVolume(next);
                    setMuted(next === 0);
                    if (videoRef.current) {
                      videoRef.current.volume = next;
                      videoRef.current.muted = next === 0;
                    }
                    preferencesService.save({ volume: next });
                  }}
                />
              </div>

              <div className="kkm-controls-group">
                <span className="kkm-shield-pill">HD</span>

                {(source.subtitles.length > 0 || audioTracks.length > 1) && (
                  <div className="relative">
                    <button
                      type="button"
                      className="glass-icon-btn"
                      aria-label="Áudio e legendas"
                      aria-expanded={trackMenuOpen}
                      onClick={() => setTrackMenuOpen((v) => !v)}
                    >
                      <Subtitles size={18} />
                    </button>
                    {trackMenuOpen && (
                      <div className="kkm-track-menu" role="menu">
                        {audioTracks.length > 1 && (
                          <div className="kkm-track-section">
                            <span>Áudio</span>
                            {audioTracks.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                className={currentAudio === t.id ? 'active' : ''}
                                onClick={() => selectAudio(t.id)}
                              >
                                {t.name}
                              </button>
                            ))}
                          </div>
                        )}
                        {source.subtitles.length > 0 && (
                          <div className="kkm-track-section">
                            <span>Legendas</span>
                            <button
                              type="button"
                              className={activeSubtitle === -1 ? 'active' : ''}
                              onClick={() => selectSubtitle(-1)}
                            >
                              Desativadas
                            </button>
                            {source.subtitles.map((s, idx) => (
                              <button
                                key={s.src}
                                type="button"
                                className={activeSubtitle === idx ? 'active' : ''}
                                onClick={() => selectSubtitle(idx)}
                              >
                                {s.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <button type="button" className="glass-icon-btn" onClick={() => void toggleFullscreen()} aria-label={effectiveExpanded ? 'Sair da tela cheia' : 'Tela cheia'} aria-pressed={effectiveExpanded}>
                  {effectiveExpanded ? <Minimize size={18} /> : <Maximize size={18} />}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {(layer === 'proxy' || layer === 'direct') && (
        <div className="kkm-iframe-wrap">
          {!frameLoaded && (
            <div className="kkm-player-status" role="status">
              <LoaderCircle size={32} className="spin" aria-hidden="true" />
              <strong>Preparando reprodução…</strong>
              <span>Aguarde um instante.</span>
            </div>
          )}
          <iframe
            key={`${layer}-${iframeSrc}-${revision}`}
            src={iframeSrc}
            title={`Player de ${title}`}
            className="kkm-player-iframe"
            allow={PLAYER_PERMISSIONS}
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => setFrameLoaded(true)}
            onError={() => {
              if (layer === 'proxy') {
                setFrameLoaded(false);
                setLayer('direct');
              }
            }}
          />
          <div className="kkm-iframe-footer">
            <span className="kkm-shield-pill">Reprodução</span>
            <div className="kkm-iframe-actions">
              <button
                type="button"
                className="kkm-mini-btn"
                onClick={() => {
                  setFrameLoaded(false);
                  setRevision((r) => r + 1);
                }}
              >
                <RefreshCw size={13} aria-hidden="true" /> Tentar novamente
              </button>
              {layer === 'proxy' && (
                <button
                  type="button"
                  className="kkm-mini-btn"
                  onClick={() => {
                    setFrameLoaded(false);
                    setLayer('direct');
                  }}
                >
                  Trocar opção
                </button>
              )}
              {layer === 'direct' && source?.proxyUrl && (
                <button
                  type="button"
                  className="kkm-mini-btn"
                  onClick={() => {
                    setFrameLoaded(false);
                    setLayer('proxy');
                  }}
                >
                  Opção principal
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
