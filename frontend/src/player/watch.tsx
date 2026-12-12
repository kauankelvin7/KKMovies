import { useCallback, useEffect, useRef, useState } from 'react';
import { enterFullscreen, leaveFullscreen, fullscreenElement } from './fullscreen';
import { useTVMode } from '../hooks/useTVMode';
import { useTVNavigation } from '../hooks/useTVNavigation';
import { createRoot } from 'react-dom/client';
import { BlockerInstall } from '../components/BlockerInstall';
import { NativeVideoPlayer } from '../components/player/NativeVideoPlayer';
import { ArrowLeft, Maximize, Minimize, CircleHelp, X } from 'lucide-react';
import { parseWatchTarget, detailPath } from './policy';
import type { WatchTarget } from './policy';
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
  try {
    target = parseWatchTarget(location.pathname, location.search);
  } catch {
    /* Invalid routes never mount a player. */
  }

  const back = target ? detailPath(target) : '/';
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
  useEffect(() => {
    if (!targetId || !targetType) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem('kkm-watch-title') || 'null');
      if (saved?.id === targetId && saved?.type === targetType && typeof saved.title === 'string') {
        const name = saved.title.slice(0, 200);
        setTitle(name);
        document.title = `${name} — KKMovies`;
      }
      sessionStorage.removeItem('kkm-watch-title');
    } catch {
      /* Playback also works when storage is unavailable. */
    }
  }, [targetId, targetType]);

  if (!target) {
    return (
      <main className="watch-invalid">
        <h1>Endereço de reprodução inválido</h1>
        <p>Escolha um título no catálogo para continuar.</p>
        <a href="/">Voltar ao catálogo</a>
      </main>
    );
  }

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
            KKMOVIES <i /> {target.type === 'tv' ? 'SÉRIE' : 'FILME'}
          </span>
          <h1>{title}</h1>
          <p>
            {target.type === 'tv'
              ? target.season !== undefined
                ? `Temporada ${target.season}${target.episode !== undefined ? ` · Episódio ${target.episode}` : ''}`
                : 'Temporadas disponíveis no player'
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
          movieId={target.id}
          mediaType={target.type}
          title={title}
          season={target.season}
          episode={target.episode}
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
