import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Flame,
  Laugh,
  Heart,
  Sparkles,
  Wand2,
  Eye,
} from 'lucide-react';

const collections = [
  { name: 'Ação', movie: 28, tv: 10759, note: 'Adrenalina em cena', tone: 'ember', icon: Flame },
  { name: 'Comédia', movie: 35, tv: 35, note: 'Uma pausa para rir', tone: 'honey', icon: Laugh },
  { name: 'Drama', movie: 18, tv: 18, note: 'Histórias que ficam', tone: 'plum', icon: Heart },
  { name: 'Ficção e fantasia', movie: 878, tv: 10765, note: 'Além do possível', tone: 'ocean', icon: Sparkles },
  { name: 'Animação', movie: 16, tv: 16, note: 'Outras formas de imaginar', tone: 'forest', icon: Wand2 },
  { name: 'Mistério', movie: 9648, tv: 9648, note: 'Junte as pistas', tone: 'slate', icon: Eye },
];

export function CatalogCollections({ type = 'movie' }: { type?: 'movie' | 'tv' }) {
  return (
    <section className="catalog-collections section-container" aria-label="Explorar por gênero">
      <div className="collection-heading">
        <h2>Qual é o seu clima hoje?</h2>
        <Link to={`/explorar?type=${type}`}>
          Todos os gêneros <ArrowUpRight size={16} />
        </Link>
      </div>
      <div className="collection-links" data-tv-row={`collections-${type}`}>
        {collections.map(({ name, movie, tv, note, tone, icon: WatermarkIcon }) => (
          <Link
            key={name}
            className={`collection-tile tone-${tone}`}
            to={`/explorar?type=${type}&genre=${type === 'tv' ? tv : movie}`}
          >
            <WatermarkIcon className="collection-watermark" size={76} strokeWidth={1.35} aria-hidden="true" />
            <span className="collection-note">{note}</span>
            <strong>{name}</strong>
            <ArrowUpRight className="collection-arrow" size={18} aria-hidden="true" />
          </Link>
        ))}
      </div>
    </section>
  );
}
