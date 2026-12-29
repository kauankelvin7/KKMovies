import React from 'react';
import { Link } from 'react-router-dom';
import { Settings } from 'lucide-react';
import { Brand } from './Brand';
import { useAppStore } from '../../store/useAppStore';
import { prefetchRoute } from '../../utils/routePrefetch';

const FOOTER_LINKS = [
  { to: '/', label: 'Início' },
  { to: '/filmes', label: 'Filmes' },
  { to: '/series', label: 'Séries' },
  { to: '/canais', label: 'TV ao Vivo' },
  { to: '/top10', label: 'Top 10' },
  { to: '/explorar', label: 'Explorar' },
  { to: '/minha-lista', label: 'Minha Lista' },
];

export const Footer: React.FC = () => {
  const openSettings = useAppStore((state) => state.openSettings);

  return (
    <footer className="site-footer">
      <div className="section-container site-footer-inner">
        <div className="site-footer-top">
          <div className="site-footer-brand">
            <Link to="/" className="brand-link" aria-label="KKMovies, início">
              <Brand />
            </Link>
            <p className="site-footer-tagline">Seu cinema, do seu jeito.</p>
          </div>

          <nav className="site-footer-nav" aria-label="Navegação do rodapé">
            {FOOTER_LINKS.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                onMouseEnter={() => prefetchRoute(link.to)}
                onFocus={() => prefetchRoute(link.to)}
              >
                {link.label}
              </Link>
            ))}
            <button type="button" className="site-footer-settings" onClick={openSettings}>
              <Settings size={14} aria-hidden="true" />
              <span>Preferências</span>
            </button>
          </nav>
        </div>

        <div className="site-footer-bottom">
          <p>Dados fornecidos pelo TMDB. Este projeto não hospeda conteúdo audiovisual.</p>
          <p className="site-footer-credit">
            Feito por Kauan
            <span aria-hidden="true">•</span>
            <a href="https://github.com/kauankelvin7/" target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
};
