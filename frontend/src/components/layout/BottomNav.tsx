/* KKMovies — Bottom Navigation (Mobile Tab Bar — 5 core destinations) */
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, Film, Tv, Radio, Bookmark } from 'lucide-react';
import { prefetchRoute } from '../../utils/routePrefetch';

const NAV_ITEMS = [
  { to: '/', label: 'Início', icon: Home },
  { to: '/filmes', label: 'Filmes', icon: Film },
  { to: '/series', label: 'Séries', icon: Tv },
  { to: '/canais', label: 'TV', icon: Radio },
  { to: '/minha-lista', label: 'Minha Lista', icon: Bookmark },
];

export const BottomNav: React.FC = () => {
  const location = useLocation();

  return (
    <nav className="ios-tab-bar safe-bottom md:hidden" aria-label="Navegação mobile">
      <div className="ios-tab-bar-inner">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
          const isActive = to === '/' ? location.pathname === '/' : location.pathname.startsWith(to);
          return (
            <Link
              key={to}
              to={to}
              className={`ios-tab-bar-item ${isActive ? 'active' : ''}`}
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              onMouseEnter={() => prefetchRoute(to)}
              onFocus={() => prefetchRoute(to)}
            >
              <span className="ios-tab-bar-icon-wrap">
                {isActive && <span className="ios-tab-bar-indicator" style={{ top: -6 }} />}
                <Icon
                  className={`w-5 h-5 ${isActive ? 'ios-tab-bar-icon-active' : ''}`}
                  fill={isActive && Icon === Bookmark ? 'currentColor' : 'none'}
                  strokeWidth={isActive ? 2.2 : 1.8}
                />
              </span>
              <span className="ios-tab-bar-label">{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
};
