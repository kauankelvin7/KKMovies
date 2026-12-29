import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { Search, Menu, X, Bookmark, Settings, Compass } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Brand } from './Brand';
import { prefetchRoute } from '../../utils/routePrefetch';

const links = [
  { to: '/', label: 'Início' },
  { to: '/filmes', label: 'Filmes' },
  { to: '/series', label: 'Séries' },
  { to: '/top10', label: 'Top 10' },
  { to: '/canais', label: 'TV ao Vivo' },
  { to: '/explorar', label: 'Explorar' },
  { to: '/minha-lista', label: 'Minha Lista' },
];

export function Header() {
  const { isMobileMenuOpen, toggleMobileMenu, closeMobileMenu } = useAppStore();
  const location = useLocation();
  const openSettings = useAppStore((state) => state.openSettings);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [scrolled, setScrolled] = useState(() => (typeof window !== 'undefined' ? window.scrollY > 24 : false));

  const active = (path: string) => (path === '/' ? location.pathname === '/' : location.pathname.startsWith(path));

  useEffect(() => {
    closeMobileMenu();
  }, [location.pathname, closeMobileMenu]);

  useEffect(() => {
    const onScroll = () => {
      const next = window.scrollY > 24;
      setScrolled((prev) => (prev === next ? prev : next));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [location.pathname]);

  useEffect(() => {
    const el = dialog.current;
    const triggerEl = trigger.current;
    if (!isMobileMenuOpen) {
      el?.close();
      return;
    }
    const previous = document.body.style.overflow;
    el?.showModal();
    document.body.style.overflow = 'hidden';
    const resize = () => {
      if (window.innerWidth >= 1024) closeMobileMenu();
    };
    window.addEventListener('resize', resize);
    return () => {
      el?.close();
      document.body.style.overflow = previous;
      window.removeEventListener('resize', resize);
      triggerEl?.focus();
    };
  }, [isMobileMenuOpen, closeMobileMenu]);

  return (
    <>
      <header className="site-header" data-scrolled={scrolled ? 'true' : 'false'}>
        <div className="site-header-inner">
          <Link to="/" className="brand-link" aria-label="KKMovies, início">
            <Brand />
          </Link>

          <nav className="desktop-links" aria-label="Navegação principal">
            {links.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                className={active(link.to) ? 'active' : ''}
                aria-current={active(link.to) ? 'page' : undefined}
                onMouseEnter={() => prefetchRoute(link.to)}
                onFocus={() => prefetchRoute(link.to)}
              >
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="header-actions">
            <Link
              className="glass-icon-btn md:hidden"
              to="/explorar"
              aria-label="Explorar catálogo"
              onMouseEnter={() => prefetchRoute('/explorar')}
              onFocus={() => prefetchRoute('/explorar')}
            >
              <Compass size={19} />
            </Link>
            <Link
              className="glass-icon-btn"
              to="/buscar"
              aria-label="Buscar filmes e séries"
              onMouseEnter={() => prefetchRoute('/buscar')}
              onFocus={() => prefetchRoute('/buscar')}
            >
              <Search size={19} />
            </Link>
            <button
              type="button"
              className="glass-icon-btn"
              onClick={openSettings}
              aria-label="Preferências de exibição"
            >
              <Settings size={19} />
            </button>
            <button
              type="button"
              ref={trigger}
              className="glass-icon-btn mobile-menu-trigger"
              aria-label="Abrir menu"
              aria-expanded={isMobileMenuOpen}
              aria-controls="mobile-navigation"
              onClick={toggleMobileMenu}
            >
              <Menu size={21} />
            </button>
          </div>
        </div>
      </header>
      {createPortal(
        <dialog
          ref={dialog}
          id="mobile-navigation"
          className="mobile-navigation"
          aria-label="Menu de navegação"
          onCancel={(event) => {
            event.preventDefault();
            closeMobileMenu();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeMobileMenu();
          }}
        >
          <div className="mobile-menu-panel">
            <div className="mobile-menu-heading">
              <Brand />
              <button type="button" className="glass-icon-btn" onClick={closeMobileMenu} aria-label="Fechar menu">
                <X size={20} />
              </button>
            </div>
            <p className="eyebrow">O que vamos assistir?</p>
            <nav>
              {links.map((link, index) => (
                <Link
                  key={link.to}
                  to={link.to}
                  onClick={closeMobileMenu}
                  className={active(link.to) ? 'active' : ''}
                  aria-current={active(link.to) ? 'page' : undefined}
                >
                  <small>0{index + 1}</small>
                  {link.label}
                </Link>
              ))}
            </nav>
            <Link className="mobile-library-link" to="/minha-lista" onClick={closeMobileMenu}>
              <Bookmark size={20} />
              <span>
                Suas próximas histórias<small>Organize os títulos que quer assistir.</small>
              </span>
            </Link>
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
