import { useCallback, useEffect, useRef, useState } from 'react';
import { enterFullscreen, leaveFullscreen, fullscreenElement } from './fullscreen';
import { useTVMode } from '../hooks/useTVMode';
import { useTVNavigation } from '../hooks/useTVNavigation';
import { createRoot } from 'react-dom/client';
import { BlockerInstall } from '../components/BlockerInstall';
import { NativeVideoPlayer } from '../components/player/NativeVideoPlayer';
import { ArrowLeft, Maximize, Minimize, CircleHelp, X } from 'lucide-react';
import { parseWatchTarget, parseLiveWatchTarget, detailPath } from './policy';
import type { WatchTarget, LiveWatchTarget } from './policy';
import './watch.css';
import '../tv.css';

// eslint-disable-next-line react-refresh/only-export-components
function WatchPage() {
  const [online, setOnline] = useState(navigator.onLine);
  const [title, setTitle] = useState('Player KKMovies');
  const page = useRef<HTMLElement>(null);
  const fullscreenButton = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [fullscreenNotice, setFullscreenNotice] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);

  const exitExpanded = useCallback(async () => {
    try {
      await leaveFullscreen();
      setExpanded(false);
      setFullscreenNotice('');
      requestAnimationFrame(() => fullscreenButton.current?.focus());
    } catch {
      setFullscreenNotice('Use Voltar ou Escape do navegador para sair da tela cheia.');
    }
  }, []);

  const expand = async () => {
    if (!page.current) return;
    const native = await enterFullscreen(page.current);
    setExpanded(true);
    setFullscreenNotice(native ? '' : 'Player ampliado. Este navegador não permitiu ocultar suas barras.');
  };

  useEffect(() => {
    const sync = () => {
      if (!fullscreenElement()) {
        setExpanded(false);
        requestAnimationFrame(() => fullscreenButton.current?.focus());
      }
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  let target: WatchTarget | undefined;
  let liveTarget: LiveWatchTarget | null = null;
  try {
    target = parseWatchTarget(location.pathname, location.search);
  } catch {
    liveTarget = parseLiveWatchTarget(location.pathname, location.search);
  }

  const back = target ? detailPath(target) : liveTarget ? '/canais' : '/';
  const { isTV } = useTVMode();
  const goBack = useCallback(() => {
    if (expanded || fullscreenElement()) void exitExpanded();
    else if (helpOpen) setHelpOpen(false);
    else location.assign(back);
  }, [back, expanded, exitExpanded, helpOpen]);

  useTVNavigation(isTV, location.pathname + location.search, goBack);

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  const targetId = target?.id;
  const targetType = target?.type;
  const liveType = liveTarget?.type;
  useEffect(() => {
    if (liveType) {
      try {
        const saved = JSON.parse(sessionStorage.getItem('kkm-watch-title') || 'null');
        if (saved?.type === liveType && typeof saved.title === 'string' && saved.title.trim()) {
          const name = saved.title.trim().slice(0, 200);
          setTitle(name);
          document.title = `${name} — KKMovies`;
          return;
        }
      } catch {
        /* Ignore storage errors. */
      }
      const fallbackLive = liveType === 'event' ? 'Evento ao vivo' : 'TV ao Vivo';
      setTitle(fallbackLive);
      document.title = `${fallbackLive} — KKMovies`;
      return;
    }

    if (!targetId || !targetType) return;
    let resolvedFromSession = false;
    try {
      const saved = JSON.parse(sessionStorage.getItem('kkm-watch-title') || 'null');
      if (saved?.id === targetId && saved?.type === targetType && typeof saved.title === 'string' && saved.title.trim()) {
        const name = saved.title.trim().slice(0, 200);
        setTitle(name);
        document.title = `${name} — KKMovies`;
        resolvedFromSession = true;
      }
    } catch {
      /* Playback also works when storage is unavailable. */
    }
    if (resolvedFromSession) return;

    // Fallback when /watch/:id is opened directly or reloaded without sessionStorage handoff
    let cancelled = false;
    const endpoint = `/api/${targetType === 'tv' ? 'series' : 'movies'}/${targetId}`;
    fetch(endpoint)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const resolved =
          (typeof data.title === 'string' && data.title.trim()) ||
          (typeof data.name === 'string' && data.name.trim()) ||
          (typeof data.original_title === 'string' && data.original_title.trim()) ||
          (typeof data.original_name === 'string' && data.original_name.trim()) ||
          '';
        if (resolved) {
          const name = resolved.slice(0, 200);
          setTitle(name);
          document.title = `${name} — KKMovies`;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [targetId, targetType, liveType]);

  if (!target && !liveTarget) {
    return (
      <main className="watch-invalid">
        <h1>Endereço de reprodução inválido</h1>
        <p>Escolha um título no catálogo para continuar.</p>
        <a href="/">Voltar ao catálogo</a>
      </main>
    );
  }

  const mediaType = liveTarget ? liveTarget.type : target!.type;
  const mediaLabel =
    mediaType === 'channel'
      ? 'Canal ao vivo'
      : mediaType === 'event'
        ? 'Evento ao vivo'
        : mediaType === 'tv'
          ? 'Série'
          : 'Filme';

  return (
    <main ref={page} className={`watch-page${expanded ? ' watch-expanded' : ''}`}>
      {expanded && (
        <button className="watch-exit-fullscreen" onClick={() => void exitExpanded()}>
          <Minimize size={20} aria-hidden="true" />
          Sair da tela cheia
        </button>
      )}
      {fullscreenNotice && (
        <p className="watch-fullscreen-notice" role="status">
          {fullscreenNotice}
        </p>
      )}
      <header className="watch-toolbar" data-tv-row="watch-toolbar">
        <a href={back} className="watch-back" aria-label="Voltar aos detalhes">
          <ArrowLeft size={22} aria-hidden="true" />
          <span>Voltar</span>
        </a>
        <div className="watch-title">
          <span className="watch-eyebrow">
            KKMovies <i /> {mediaLabel}
          </span>
          <h1>{title}</h1>
          <p>
            {target?.type === 'tv'
              ? target.season !== undefined
                ? `Temporada ${target.season}${target.episode !== undefined ? ` · Episódio ${target.episode}` : ''}`
                : 'Temporadas disponíveis no player'
              : liveTarget
                ? 'Transmissão em tempo real'
                : 'Seu cinema, do seu jeito.'}
          </p>
        </div>
        <div className="watch-actions">
          <button
            className="watch-icon-button"
            aria-label={helpOpen ? 'Fechar ajuda' : 'Ajuda com a reprodução'}
            title="Ajuda"
            aria-expanded={helpOpen}
            aria-controls="watch-help-panel"
            onClick={() => setHelpOpen((value) => !value)}
          >
            {helpOpen ? <X size={21} aria-hidden="true" /> : <CircleHelp size={21} aria-hidden="true" />}
          </button>
          <button ref={fullscreenButton} className="watch-fullscreen" onClick={() => void expand()}>
            <Maximize size={21} aria-hidden="true" />
            <span>Tela cheia</span>
          </button>
        </div>
      </header>
      <section className="watch-stage" aria-label="Reprodução">
        <NativeVideoPlayer
          movieId={target?.id ?? 0}
          mediaType={mediaType}
          liveUrl={liveTarget?.embedUrl}
          title={title}
          season={target?.season}
          episode={target?.episode}
          onBack={goBack}
          containerRef={page}
        />
      </section>
      <footer className="watch-help">
        <p role="status">
          {!online
            ? 'Sem conexão. Reconecte-se e tente novamente.'
            : 'Áudio e legendas disponíveis nos controles do vídeo.'}
        </p>
        {isTV && (
          <p className="watch-remote-hint">
            <kbd>↑ ↓ ← →</kbd> Navegar <kbd>OK</kbd> Selecionar <kbd>Voltar</kbd> Sair
          </p>
        )}
      </footer>
      <section
        id="watch-help-panel"
        className="watch-help-panel"
        hidden={!helpOpen || expanded}
        aria-label="Ajuda com a reprodução"
      >
        <h2>Precisa de ajuda?</h2>
        <p>
          Se o vídeo demorar para iniciar, toque em Tentar novamente ou escolha outra opção de reprodução. Áudio e
          legendas podem ser ajustados diretamente nos controles do vídeo.
        </p>
        <BlockerInstall />
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<WatchPage />);
