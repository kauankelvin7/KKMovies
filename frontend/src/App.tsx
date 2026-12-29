import { BrowserRouter as Router, Routes, Route, useLocation, Link, useNavigate } from 'react-router-dom';
import { useEffect, useRef, lazy, Suspense, useState, useCallback } from 'react';
import { useTVMode } from './hooks/useTVMode';
import { useTVNavigation } from './hooks/useTVNavigation';
import { TVSidebar } from './components/layout/TVSidebar';
import { Header } from './components/layout/Header';
import { Footer } from './components/layout/Footer';
import { BottomNav } from './components/layout/BottomNav';
import { PlayerModal } from './components/player/PlayerModal';
import { SettingsModal } from './components/SettingsModal';
import { ToastContainer } from './components/ui/Toast';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ApiStatusBar } from './components/ApiStatusBar';
import { InstallBanner } from './components/ui/InstallBanner';
import { SkeletonCard } from './components/ui/Skeleton';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useAppStore } from './store/useAppStore';
import { parseWatchTarget, watchDocumentPath } from './player/policy';
import { routeLoaders } from './utils/routePrefetch';

/* Lazy-loaded pages */
const MovieDetailsPage = lazy(routeLoaders.movieDetail);
const HomePage = lazy(routeLoaders.home);
const SearchPage = lazy(routeLoaders.buscar);
const CatalogPage = lazy(routeLoaders.explorar);
const FilmesPage = lazy(routeLoaders.filmes);
const SeriesPage = lazy(routeLoaders.series);
const SeriesDetailPage = lazy(routeLoaders.seriesDetail);
const MyListPage = lazy(routeLoaders.minhaLista);
const Top10Page = lazy(routeLoaders.top10);
const LiveTVPage = lazy(routeLoaders.canais);

/* Loading fallback — minimal spinner */
function PageLoader() {
  return <div className="route-loading section-container" role="status" aria-label="Carregando página"><div className="route-loading-heading skeleton"/><p>Preparando o catálogo…</p><div className="catalog-grid">{Array.from({ length: 6 }, (_, index) => <SkeletonCard key={index}/>)}</div></div>;
}

/* Page transition wrapper */
function AnimatedPage({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return (
    <div key={location.pathname} className="page-enter">
      {children}
    </div>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AppShell />
      </Router>
    </ErrorBoundary>
  );
}

function AppShell() {
  useKeyboardShortcuts();
  const location = useLocation();
  const navigate = useNavigate();
  const { isTV } = useTVMode();
  const [tvMenuOpen, setTVMenuOpen] = useState(false);
  const openTVMenu = useCallback(() => setTVMenuOpen(true), []);
  const closeTVMenu = useCallback(() => setTVMenuOpen(false), []);
  const tvBack = useCallback(() => {
    if (window.history.state?.idx > 0) navigate(-1);
    else if (location.pathname !== '/') navigate('/');
    else setTVMenuOpen(true);
  }, [navigate, location.pathname]);
  useTVNavigation(isTV, location.pathname + location.search, tvBack, openTVMenu);
  const details = useAppStore(state => state.detailsModal);
  const closeDetails = useAppStore(state => state.closeDetails);
  const previousPath = useRef(location.pathname);
  useEffect(() => {
    if (previousPath.current === location.pathname) return;
    previousPath.current = location.pathname;
    window.scrollTo(0, 0);
    if (!location.state?.focusSearch) document.getElementById('page-content')?.focus({ preventScroll: true });
  }, [location.pathname, location.state]);
  useEffect(() => {
    if (details.isOpen && details.contentId) {
      navigate(`/${details.mediaType === 'tv' ? 'series' : 'filme'}/${details.contentId}`);
      closeDetails();
    }
  }, [details, navigate, closeDetails]);

  return (
    <>
      <div
        className="flex flex-col min-h-screen"
        style={{ background: 'var(--surface-0)', color: 'white' }}
      >
        <a className="skip-link glass-button primary" href="#page-content">Pular para o conteúdo</a>
        {isTV ? <TVSidebar open={tvMenuOpen} onOpen={openTVMenu} onClose={closeTVMenu} /> : <Header />}

        <div id="page-content" tabIndex={-1}>
        <Suspense fallback={<PageLoader />}>
          <AnimatedPage>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/filmes" element={<FilmesPage />} />
              <Route path="/series" element={<SeriesPage />} />
              <Route path="/series/:id" element={<SeriesDetailPage />} /> {/* <-- ROTA ADICIONADA */}
              <Route path="/serie/:id" element={<SeriesDetailPage />} />  {/* <-- SUPORTE AO SINGULAR */}
              <Route path="/buscar" element={<SearchPage />} />
              <Route path="/explorar" element={<CatalogPage />} />
              <Route path="/minha-lista" element={<MyListPage />} />
              <Route path="/top10" element={<Top10Page />} />
              <Route path="/canais" element={<LiveTVPage />} />
              {/* Legacy routes redirect to modal via HomePage */}
              <Route path="/watch/:id" element={<WatchFallbackPage />} />
              <Route path="/filme/:id" element={<MovieDetailsPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </AnimatedPage>
        </Suspense>
        </div>

        {!isTV && <Footer />}
        {!isTV && <BottomNav />}
      </div>

      {/* Global overlays */}
      <SettingsModal />
      <PlayerModal />
      <ToastContainer />
      <ApiStatusBar />
      {!isTV && <InstallBanner />}
    </>
  );
}

function NotFoundPage() {
  return <main className="section-container min-h-[70vh] flex flex-col items-start justify-center gap-5 pt-24"><p className="eyebrow">404 · PÁGINA NÃO ENCONTRADA</p><h1 className="hero-title">Essa cena não existe.</h1><p className="text-white/60">O endereço pode ter mudado. Encontre filmes e séries no catálogo.</p><Link to="/explorar" className="glass-button primary">Explorar catálogo</Link></main>;
}

function WatchFallbackPage() {
  const location = useLocation();
  const [error, setError] = useState('');
  useEffect(() => {
    try {
      const target = parseWatchTarget(location.pathname, location.search);
      const stateTitle = (location.state as { title?: unknown } | null)?.title;
      if (typeof stateTitle === 'string' && stateTitle.trim()) {
        try {
          sessionStorage.setItem(
            'kkm-watch-title',
            JSON.stringify({ id: target.id, type: target.type, title: stateTitle.trim().slice(0, 200) }),
          );
        } catch {
          /* Ignore storage errors. */
        }
      }
      window.location.replace(watchDocumentPath(target));
    } catch {
      setError('Endereço de reprodução inválido.');
    }
  }, [location.pathname, location.search, location.state]);
  if (error) return <main className="section-container min-h-[70vh] flex flex-col items-start justify-center gap-5 pt-24"><p className="eyebrow">REPRODUÇÃO</p><h1 className="hero-title">Não foi possível abrir o player.</h1><p className="text-white/60">{error}</p><Link to="/explorar" className="glass-button primary">Explorar catálogo</Link></main>;
  return <main className="section-container min-h-[70vh] flex flex-col items-start justify-center gap-5 pt-24"><p className="eyebrow">REPRODUÇÃO</p><h1 className="hero-title">Abrindo player…</h1><p className="text-white/60">Redirecionando para o ambiente seguro de reprodução.</p></main>;
}
export default App;
