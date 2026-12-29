import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Gauge,
  SkipForward,
  X,
} from 'lucide-react';
import { resolvePlayerSource, type ResolvedPlayerSource } from '../../services/movieService';
import { progressService, preferencesService } from '../../services/storageService';
import { useLibraryStore } from '../../store/useLibraryStore';
import { PLAYER_PERMISSIONS, embedUrl, sanitizeLiveEmbedUrl } from '../../player/policy';
import { enterFullscreen, enterVideoFullscreen, leaveFullscreen, fullscreenElement } from '../../player/fullscreen';
import { remoteKey } from '../../tv/navigation';
import './player.css';

export interface NextEpisodeTarget {
  season: number;
  episode: number;
  name?: string;
}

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
  onControlsVisibilityChange?: (visible: boolean) => void;
  nextEpisode?: NextEpisodeTarget | null;
  onPlayNextEpisode?: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const;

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
  onControlsVisibilityChange,
  nextEpisode,
  onPlayNextEpisode,
}: NativeVideoPlayerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrubRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const hideTimer = useRef<number | null>(null);
  const seekFeedbackTimer = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);
  const lastSavedAt = useRef(0);
  const resolveRequestId = useRef(0);

  const saveProgress = useLibraryStore((s) => s.saveProgress);

  const [source, setSource] = useState<ResolvedPlayerSource | null>(null);
  const [layer, setLayer] = useState<'resolving' | 'native' | 'proxy' | 'direct'>('resolving');
  const [revision, setRevision] = useState(0);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [slowWait, setSlowWait] = useState(false);

  // Native video states
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(() => preferencesService.get().volume);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cssExpanded, setCssExpanded] = useState(false);
  const [audioTracks, setAudioTracks] = useState<Array<{ id: number; name: string }>>([]);
  const [currentAudio, setCurrentAudio] = useState(-1);
  const [activeSubtitle, setActiveSubtitle] = useState(-1);
  const [trackMenuOpen, setTrackMenuOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [scrubHover, setScrubHover] = useState<{ pct: number; time: number } | null>(null);
  const [scrubDragging, setScrubDragging] = useState(false);
  const [seekRipple, setSeekRipple] = useState<{ side: 'left' | 'right'; delta: number; key: number } | null>(null);
  const [nextDismissed, setNextDismissed] = useState(false);

  const titleRef = useRef(title);
  titleRef.current = title;
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const playbackRateRef = useRef(playbackRate);
  volumeRef.current = volume;
  mutedRef.current = muted;
  playbackRateRef.current = playbackRate;

  const isLive = mediaType === 'channel' || mediaType === 'event';
  const safeLiveUrl = isLive ? sanitizeLiveEmbedUrl(liveUrl) : null;

  const directFallbackUrl = useMemo(
    () =>
      isLive
        ? safeLiveUrl || ''
        : embedUrl({
            id: movieId,
            type: mediaType,
            season: mediaType === 'tv' ? season : undefined,
            episode: mediaType === 'tv' ? episode : undefined,
          }),
    [isLive, safeLiveUrl, movieId, mediaType, season, episode],
  );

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

  // Stable ref so metadata updates (title, episodeName, etc.) NEVER destroy/recreate hls.js
  const persistPositionRef = useRef(persistPosition);
  persistPositionRef.current = persistPosition;

  // Reset per-episode UI states when target content changes
  useEffect(() => {
    setNextDismissed(false);
    setBufferedEnd(0);
    setCurrentTime(0);
    setDuration(0);
  }, [movieId, season, episode]);

  // Notify parent modal (e.g. floating fullscreen toolbar) when control visibility changes
  useEffect(() => {
    onControlsVisibilityChange?.(controlsVisible || !playing || layer !== 'native');
  }, [controlsVisible, playing, layer, onControlsVisibilityChange]);

  // Show discreet "Trocar opção" action after 3s wait so users are never stuck on spinner
  useEffect(() => {
    const waiting = layer === 'resolving' || ((layer === 'proxy' || layer === 'direct') && !frameLoaded);
    if (!waiting) {
      setSlowWait(false);
      return;
    }
    setSlowWait(false);
    const timer = window.setTimeout(() => setSlowWait(true), 3000);
    return () => window.clearTimeout(timer);
  }, [layer, frameLoaded, revision]);

  // Layer 1 resolution -> fallback to Layer 2 / Layer 3 (NEVER depends on `title`)
  useEffect(() => {
    let cancelled = false;
    const reqId = ++resolveRequestId.current;
    setLayer('resolving');
    setFrameLoaded(false);
    setAudioTracks([]);
    setActiveSubtitle(-1);
    setTrackMenuOpen(false);
    setSpeedMenuOpen(false);

    if (isLive && !safeLiveUrl) {
      setSource(null);
      setLayer('direct');
      return () => {
        cancelled = true;
      };
    }

    resolvePlayerSource(mediaType, movieId, season, episode, safeLiveUrl ?? liveUrl)
      .then((resolved) => {
        if (cancelled || reqId !== resolveRequestId.current) return;
        const normalizedDirect = isLive
          ? sanitizeLiveEmbedUrl(resolved.directUrl) || directFallbackUrl
          : resolved.directUrl || directFallbackUrl;
        setSource({ ...resolved, directUrl: normalizedDirect });
        if (resolved.mode === 'hls' || resolved.mode === 'mp4') {
          if (typeof window !== 'undefined' && window.KKMoviesTV?.openNativePlayer) {
            window.KKMoviesTV.openNativePlayer(
              resolved.streamUrl,
              titleRef.current,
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
        if (cancelled || reqId !== resolveRequestId.current) return;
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
  }, [isLive, safeLiveUrl, movieId, mediaType, liveUrl, season, episode, revision, directFallbackUrl]);

  const switchToDirectNow = useCallback(() => {
    resolveRequestId.current++;
    setSource((prev) =>
      prev ?? {
        mode: 'direct',
        streamUrl: directFallbackUrl,
        proxyUrl: '',
        directUrl: directFallbackUrl,
        subtitles: [],
        server: 'warezcdn',
      },
    );
    setFrameLoaded(false);
    setLayer('direct');
  }, [directFallbackUrl]);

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
      video.playbackRate = playbackRateRef.current;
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
      persistPositionRef.current(true);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute('src');
      video.load();
    };
  }, [layer, source, movieId, season, episode]);

  // Listen for Back key forwarded from Layer 2 iframe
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

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      if (seekFeedbackTimer.current) window.clearTimeout(seekFeedbackTimer.current);
    };
  }, []);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && !trackMenuOpen && !speedMenuOpen && !scrubDragging) {
        setControlsVisible(false);
      }
    }, 3000);
  }, [trackMenuOpen, speedMenuOpen, scrubDragging]);

  // Restart auto-hide timer when playback resumes or menus close
  useEffect(() => {
    if (layer !== 'native') return;
    if (!playing || trackMenuOpen || speedMenuOpen || scrubDragging) {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      setControlsVisible(true);
      return;
    }
    revealControls();
  }, [layer, playing, trackMenuOpen, speedMenuOpen, scrubDragging, revealControls]);

  const updateBuffered = useCallback(() => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    let end = 0;
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= v.currentTime + 1 && v.buffered.end(i) > end) {
        end = v.buffered.end(i);
      }
    }
    if (end === 0 && v.buffered.length > 0) {
      end = v.buffered.end(v.buffered.length - 1);
    }
    setBufferedEnd(end);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else {
      v.pause();
      persistPositionRef.current(true);
    }
    revealControls();
  }, [revealControls]);

  const seekBy = useCallback(
    (delta: number, showVisualRipple = false) => {
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration)) return;
      v.currentTime = Math.min(Math.max(0, v.currentTime + delta), v.duration);
      setCurrentTime(v.currentTime);
      revealControls();
      if (showVisualRipple) {
        setSeekRipple({ side: delta < 0 ? 'left' : 'right', delta, key: Date.now() });
        if (seekFeedbackTimer.current) window.clearTimeout(seekFeedbackTimer.current);
        seekFeedbackTimer.current = window.setTimeout(() => setSeekRipple(null), 700);
      }
    },
    [revealControls],
  );

  const adjustVolume = useCallback(
    (delta: number) => {
      const next = Math.min(1, Math.max(0, Math.round((volumeRef.current + delta) * 20) / 20));
      setVolume(next);
      setMuted(next === 0);
      if (videoRef.current) {
        videoRef.current.volume = next;
        videoRef.current.muted = next === 0;
      }
      preferencesService.save({ volume: next });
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

  const selectSubtitle = useCallback((index: number) => {
    const v = videoRef.current;
    if (!v) return;
    for (let i = 0; i < v.textTracks.length; i++) {
      v.textTracks[i].mode = i === index ? 'showing' : 'hidden';
    }
    setActiveSubtitle(index);
    setTrackMenuOpen(false);
  }, []);

  const cycleSubtitles = useCallback(() => {
    const count = source?.subtitles.length ?? 0;
    if (count === 0) return;
    const next = activeSubtitle + 1 >= count ? -1 : activeSubtitle + 1;
    selectSubtitle(next);
    revealControls();
  }, [source?.subtitles.length, activeSubtitle, selectSubtitle, revealControls]);

  const selectSpeed = useCallback(
    (rate: number) => {
      setPlaybackRate(rate);
      if (videoRef.current) videoRef.current.playbackRate = rate;
      setSpeedMenuOpen(false);
      revealControls();
    },
    [revealControls],
  );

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

  // Remote & full desktop keyboard shortcuts for Layer 1 native player
  useEffect(() => {
    if (layer !== 'native') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isFormField = Boolean(target?.matches('input, textarea, select') || target?.isContentEditable);
      if (isFormField) return;
      const isTvMode = document.documentElement.classList.contains('tv-mode');
      const k = remoteKey(event.key, event.keyCode);

      if (k === 'MediaPlayPause' || event.key === 'k' || event.key === 'K' || (event.key === ' ' && !target?.matches('button, [role="slider"]'))) {
        event.preventDefault();
        togglePlay();
      } else if (k === 'MediaPlay') {
        event.preventDefault();
        videoRef.current?.play().catch(() => {});
        revealControls();
      } else if (k === 'MediaPause') {
        event.preventDefault();
        videoRef.current?.pause();
        persistPositionRef.current(true);
        revealControls();
      } else if (k === 'MediaStop') {
        event.preventDefault();
        videoRef.current?.pause();
        persistPositionRef.current(true);
        onBack?.();
      } else if (k === 'MediaFastForward' || (!isTvMode && event.key === 'ArrowRight' && !target?.matches('[role="slider"]'))) {
        event.preventDefault();
        seekBy(10, true);
      } else if (k === 'MediaRewind' || (!isTvMode && event.key === 'ArrowLeft' && !target?.matches('[role="slider"]'))) {
        event.preventDefault();
        seekBy(-10, true);
      } else if (!isTvMode && event.key === 'ArrowUp' && !target?.matches('button, [role="menuitem"]')) {
        event.preventDefault();
        adjustVolume(0.1);
      } else if (!isTvMode && event.key === 'ArrowDown' && !target?.matches('button, [role="menuitem"]')) {
        event.preventDefault();
        adjustVolume(-0.1);
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        void toggleFullscreen();
      } else if (event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        toggleMute();
      } else if (event.key === 'c' || event.key === 'C') {
        event.preventDefault();
        cycleSubtitles();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [layer, togglePlay, seekBy, adjustVolume, toggleFullscreen, toggleMute, cycleSubtitles, revealControls, onBack]);

  const selectAudio = (index: number) => {
    if (hlsRef.current) {
      hlsRef.current.audioTrack = index;
      setCurrentAudio(index);
    }
    setTrackMenuOpen(false);
  };

  // Custom scrubber pointer math
  const computeScrubFromClientX = useCallback(
    (clientX: number) => {
      const el = scrubRef.current;
      if (!el || !Number.isFinite(duration) || duration <= 0) return { pct: 0, time: 0 };
      const rect = el.getBoundingClientRect();
      const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
      return { pct: ratio * 100, time: ratio * duration };
    },
    [duration],
  );

  const seekToTime = useCallback(
    (nextTime: number) => {
      if (!videoRef.current || !Number.isFinite(duration) || duration <= 0) return;
      const clamped = Math.min(duration, Math.max(0, nextTime));
      videoRef.current.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration],
  );

  // Mobile lateral double-tap (±10s)
  const handleVideoTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLVideoElement>) => {
      if (isLive || event.changedTouches.length !== 1) return;
      const touch = event.changedTouches[0];
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const relX = (touch.clientX - rect.left) / rect.width;
      const side: 'left' | 'right' | null = relX < 0.38 ? 'left' : relX > 0.62 ? 'right' : null;
      if (!side) {
        lastTapRef.current = null;
        return;
      }
      const now = Date.now();
      const prev = lastTapRef.current;
      if (prev && prev.side === side && now - prev.time < 320) {
        event.preventDefault();
        lastTapRef.current = null;
        seekBy(side === 'left' ? -10 : 10, true);
      } else {
        lastTapRef.current = { time: now, side };
      }
    },
    [isLive, seekBy],
  );

  const iframeSrc = layer === 'proxy' ? source?.proxyUrl || directFallbackUrl : source?.directUrl || directFallbackUrl;
  const playedPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, Math.max(playedPct, (bufferedEnd / duration) * 100)) : 0;
  const remainingSec = duration > 0 ? Math.max(0, Math.ceil(duration - currentTime)) : 0;
  const showNextEpisodeCard =
    layer === 'native' &&
    !isLive &&
    Boolean(nextEpisode && onPlayNextEpisode) &&
    !nextDismissed &&
    duration > 40 &&
    remainingSec > 0 &&
    remainingSec <= 20;
  const hideCursor = layer === 'native' && playing && !controlsVisible;

  return (
    <div
      ref={stageRef}
      className={`kkm-player-stage${!onToggleExpand && cssExpanded ? ' kkm-player-expanded' : ''}${hideCursor ? ' kkm-controls-hidden' : ''}`}
      onMouseMove={revealControls}
      onTouchStart={revealControls}
    >
      {layer === 'resolving' && (
        <div className="kkm-player-status" role="status">
          <LoaderCircle size={34} className="spin" aria-hidden="true" />
          <strong>Preparando reprodução…</strong>
          <span>Carregando seu vídeo em alta definição.</span>
          {slowWait && (
            <button type="button" className="kkm-mini-btn kkm-slow-switch" onClick={switchToDirectNow}>
              Trocar opção
            </button>
          )}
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
            onTouchEnd={handleVideoTouchEnd}
            onPlay={() => { setPlaying(true); setBuffering(false); }}
            onPause={() => { setPlaying(false); persistPositionRef.current(true); }}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            onProgress={updateBuffered}
            onTimeUpdate={() => {
              if (!videoRef.current) return;
              setCurrentTime(videoRef.current.currentTime);
              updateBuffered();
              persistPositionRef.current(false);
            }}
            onLoadedMetadata={() => {
              if (!videoRef.current) return;
              setDuration(videoRef.current.duration || 0);
              updateBuffered();
            }}
            onEnded={() => {
              persistPositionRef.current(true);
              if (nextEpisode && onPlayNextEpisode && !nextDismissed && preferencesService.get().autoplay) {
                onPlayNextEpisode();
              }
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

          {seekRipple && (
            <div
              key={seekRipple.key}
              className={`kkm-seek-ripple kkm-seek-ripple--${seekRipple.side}`}
              aria-hidden="true"
            >
              {seekRipple.delta < 0 ? <RotateCcw size={22} /> : <RotateCw size={22} />}
              <span>{seekRipple.delta > 0 ? `+${seekRipple.delta}s` : `${seekRipple.delta}s`}</span>
            </div>
          )}

          {buffering && (
            <div className="kkm-player-buffering" aria-label="Carregando vídeo">
              <LoaderCircle size={38} className="spin" />
            </div>
          )}

          {showNextEpisodeCard && nextEpisode && onPlayNextEpisode && (
            <aside className="kkm-next-episode-card" aria-label="Próximo episódio">
              <div className="kkm-next-episode-head">
                <span className="kkm-next-episode-eyebrow">
                  Próximo episódio · T{nextEpisode.season}E{String(nextEpisode.episode).padStart(2, '0')}
                </span>
                <span className="kkm-next-episode-countdown">em {remainingSec}s</span>
              </div>
              {nextEpisode.name && <strong className="kkm-next-episode-title">{nextEpisode.name}</strong>}
              <div className="kkm-next-episode-actions">
                <button type="button" className="glass-button primary kkm-next-btn" onClick={onPlayNextEpisode}>
                  <SkipForward size={15} aria-hidden="true" /> Assistir agora
                </button>
                <button
                  type="button"
                  className="glass-button kkm-next-btn"
                  onClick={() => setNextDismissed(true)}
                >
                  <X size={15} aria-hidden="true" /> Cancelar
                </button>
              </div>
            </aside>
          )}

          <div className={`kkm-native-controls ${controlsVisible ? 'visible' : ''}`}>
            {!isLive && (
              <div className="kkm-progress-row">
                <span className="kkm-time">{formatTime(currentTime)}</span>
                <div
                  ref={scrubRef}
                  role="slider"
                  tabIndex={0}
                  className={`kkm-scrubber${scrubDragging ? ' is-dragging' : ''}`}
                  aria-label="Linha do tempo"
                  aria-valuemin={0}
                  aria-valuemax={Math.floor(duration || 0)}
                  aria-valuenow={Math.floor(currentTime)}
                  aria-valuetext={`${formatTime(currentTime)} de ${formatTime(duration)}`}
                  onPointerMove={(e) => {
                    const next = computeScrubFromClientX(e.clientX);
                    setScrubHover(next);
                    if (scrubDragging) seekToTime(next.time);
                  }}
                  onPointerLeave={() => {
                    if (!scrubDragging) setScrubHover(null);
                  }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setScrubDragging(true);
                    const next = computeScrubFromClientX(e.clientX);
                    setScrubHover(next);
                    seekToTime(next.time);
                    revealControls();
                  }}
                  onPointerUp={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    setScrubDragging(false);
                  }}
                  onPointerCancel={() => setScrubDragging(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      seekBy(10);
                    } else if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      seekBy(-10);
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      seekToTime(0);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      seekToTime(duration);
                    }
                  }}
                >
                  {scrubHover && duration > 0 && (
                    <span
                      className="kkm-scrub-tooltip"
                      style={{ left: `${Math.min(94, Math.max(6, scrubHover.pct))}%` }}
                      aria-hidden="true"
                    >
                      {formatTime(scrubHover.time)}
                    </span>
                  )}
                  <div className="kkm-scrub-track">
                    <div className="kkm-scrub-buffered" style={{ width: `${bufferedPct}%` }} />
                    <div className="kkm-scrub-played" style={{ width: `${playedPct}%` }} />
                  </div>
                  <span className="kkm-scrub-thumb" style={{ left: `${playedPct}%` }} aria-hidden="true" />
                </div>
                <span className="kkm-time">{formatTime(duration)}</span>
              </div>
            )}

            <div className="kkm-controls-bar" data-tv-row="player-controls">
              <div className="kkm-controls-group">
                <button type="button" className="glass-icon-btn" onClick={togglePlay} aria-label={playing ? 'Pausar' : 'Reproduzir'}>
                  {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
                </button>
                {!isLive && (
                  <>
                    <button type="button" className="glass-icon-btn" onClick={() => seekBy(-10, true)} aria-label="Voltar 10 segundos">
                      <RotateCcw size={18} />
                    </button>
                    <button type="button" className="glass-icon-btn" onClick={() => seekBy(10, true)} aria-label="Avançar 10 segundos">
                      <RotateCw size={18} />
                    </button>
                  </>
                )}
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

                {!isLive && (
                  <div className="relative">
                    <button
                      type="button"
                      className="kkm-speed-btn"
                      aria-label={`Velocidade de reprodução: ${playbackRate}x`}
                      aria-expanded={speedMenuOpen}
                      onClick={() => {
                        setSpeedMenuOpen((v) => !v);
                        setTrackMenuOpen(false);
                      }}
                    >
                      <Gauge size={15} aria-hidden="true" />
                      <span>{playbackRate}x</span>
                    </button>
                    {speedMenuOpen && (
                      <div className="kkm-track-menu kkm-speed-menu" role="menu">
                        <div className="kkm-track-section">
                          <span>Velocidade</span>
                          {SPEED_OPTIONS.map((rate) => (
                            <button
                              key={rate}
                              type="button"
                              role="menuitemradio"
                              aria-checked={playbackRate === rate}
                              className={playbackRate === rate ? 'active' : ''}
                              onClick={() => selectSpeed(rate)}
                            >
                              {rate === 1 ? 'Normal (1x)' : `${rate}x`}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {(source.subtitles.length > 0 || audioTracks.length > 1) && (
                  <div className="relative">
                    <button
                      type="button"
                      className="glass-icon-btn"
                      aria-label="Áudio e legendas"
                      aria-expanded={trackMenuOpen}
                      onClick={() => {
                        setTrackMenuOpen((v) => !v);
                        setSpeedMenuOpen(false);
                      }}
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
              {slowWait && (
                <div className="kkm-iframe-actions mt-2">
                  {layer === 'proxy' && (
                    <button type="button" className="kkm-mini-btn kkm-slow-switch" onClick={switchToDirectNow}>
                      Trocar opção
                    </button>
                  )}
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
                </div>
              )}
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
                  onClick={switchToDirectNow}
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
