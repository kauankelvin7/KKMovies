import { NavLink } from 'react-router-dom';
import { useLayoutEffect, useRef } from 'react';
import { remoteKey } from '../../tv/navigation';
import { Home, Film, Tv, Radio, Search, Compass, Bookmark, Trophy, Settings } from 'lucide-react';
import { Brand } from './Brand';
import { useAppStore } from '../../store/useAppStore';
import { usePlayerStore } from '../../store/usePlayerStore';
import { prefetchRoute } from '../../utils/routePrefetch';

const links = [
  { to: '/', label: 'Início', icon: Home },
  { to: '/buscar', label: 'Buscar', icon: Search },
  { to: '/filmes', label: 'Filmes', icon: Film },
  { to: '/series', label: 'Séries', icon: Tv },
  { to: '/canais', label: 'TV ao Vivo', icon: Radio },
  { to: '/explorar', label: 'Explorar', icon: Compass },
  { to: '/top10', label: 'Top 10', icon: Trophy },
  { to: '/minha-lista', label: 'Minha lista', icon: Bookmark },
];

export function TVSidebar({
  open,
  onOpen: _onOpen,
  onClose,
}: {
  open: boolean;
  onOpen?: () => void;
  onClose: () => void;
}) {
  const openSettings = useAppStore((state) => state.openSettings);
  const playerOpen = usePlayerStore((state) => state.isOpen);
  const railRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    if (!open || playerOpen) return;
    const rail = railRef.current;
    const previous = document.activeElement as HTMLElement | null;
    (
      rail?.querySelector<HTMLElement>('[aria-current="page"]') ||
      rail?.querySelector<HTMLElement>('nav a')
    )?.focus();
    return () => {
      if (previous?.isConnected && !rail?.contains(previous)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, playerOpen]);

  // Never render the TV rail over the active PlayerModal
  if (playerOpen) return null;

  return (
    <>
      {open && <div className="tv-menu-backdrop" aria-hidden="true" onClick={onClose} />}
      <aside
        id="tv-navigation"
        ref={railRef}
        className={`tv-rail tv-sidebar ${open ? 'expanded' : 'collapsed'}`}
        role={open ? 'dialog' : 'navigation'}
        aria-modal={open ? true : undefined}
        aria-label="Menu de navegação"
        onMouseLeave={() => { if (open) onClose(); }}
        onKeyDown={(event) => {
          const key = remoteKey(event.key, event.keyCode);
          if (key === 'Escape' || key === 'ArrowRight') {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
          if (key === 'Tab' && open) {
            const items = Array.from(railRef.current?.querySelectorAll<HTMLElement>('a, button') || []);
            const index = items.indexOf(document.activeElement as HTMLElement);
            event.preventDefault();
            items[(index + (event.shiftKey ? items.length - 1 : 1)) % items.length]?.focus();
          }
        }}
      >
        <div className="tv-sidebar-heading">
          <div className="tv-rail-brand-slot">
            <span className="tv-rail-icon">
              <Brand compact />
            </span>
            <span className="tv-rail-label tv-rail-brand-name" aria-hidden={!open}>
              KK<span>MOVIES</span>
            </span>
          </div>
        </div>

        <nav aria-label="Navegação principal">
          {links.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              tabIndex={open ? 0 : -1}
              onClick={onClose}
              onMouseEnter={() => prefetchRoute(to)}
              onFocus={() => prefetchRoute(to)}
              title={label}
            >
              <span className="tv-rail-icon">
                <Icon aria-hidden="true" size={22} />
              </span>
              <span className="tv-rail-label">{label}</span>
            </NavLink>
          ))}

          <hr className="tv-rail-divider" aria-hidden="true" />

          <button
            type="button"
            tabIndex={open ? 0 : -1}
            title="Preferências"
            onClick={() => {
              onClose();
              openSettings();
            }}
          >
            <span className="tv-rail-icon">
              <Settings aria-hidden="true" size={22} />
            </span>
            <span className="tv-rail-label">Preferências</span>
          </button>
        </nav>
      </aside>
    </>
  );
}
