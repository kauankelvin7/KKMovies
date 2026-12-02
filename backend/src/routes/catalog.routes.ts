import { Router } from 'express';
import { catalogRoute, streamingRoute, CatalogError } from '../services/catalog.service';
import { resolveStream, fetchSanitizedEmbed } from '../services/player.service';

export function contentRouter(type: 'movie' | 'tv' | 'streaming') {
  const router = Router();
  router.use(async (req, res) => {
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); res.status(405).json({ error: 'Método não permitido.' }); return; }
    try {
      const parts = req.path.split('/').filter(Boolean);
      const query = Object.fromEntries(Object.entries(req.query).filter(([, value]) => typeof value === 'string')) as Record<string, string>;

      if (type === 'streaming' && parts.length === 1 && (parts[0] === 'resolve' || parts[0] === 'proxy')) {
        const mediaType = query.type === 'tv' ? 'tv' : query.type === 'movie' ? 'movie' : null;
        if (!mediaType || !query.id) throw new CatalogError('Parâmetros de reprodução inválidos.', 400);
        if (parts[0] === 'resolve') {
          const resolved = await resolveStream(mediaType, query.id, query.season, query.episode);
          res.setHeader('Cache-Control', 'private, max-age=180');
          res.json(resolved);
          return;
        }
        const { html, status } = await fetchSanitizedEmbed(mediaType, query.id, query.season, query.episode);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.status(status).send(html);
        return;
      }

      const data = type === 'streaming' ? await streamingRoute(parts, query) : await catalogRoute(type, parts, query);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(error instanceof CatalogError ? error.status : 502).json({ error: error instanceof CatalogError ? error.message : 'Catálogo temporariamente indisponível.' });
    }
  });
  return router;
}
