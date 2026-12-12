import axios from 'axios';
import { CatalogError, playerUrl, providerBase, sanitizeProviderPlaybackUrl } from './catalog.service';

export interface SubtitleTrack {
  label: string;
  lang: string;
  src: string;
}

export interface ResolvedStream {
  mode: 'hls' | 'mp4' | 'proxy' | 'direct';
  streamUrl: string;
  proxyUrl: string;
  directUrl: string;
  subtitles: SubtitleTrack[];
  server: 'warezcdn';
}

const RESOLVE_TTL_MS = 5 * 60_000;
const resolveCache = new Map<string, { expires: number; value: ResolvedStream }>();

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
};

const AD_DOMAIN_PATTERN =
  /(?:popads|popcash|propellerads|propeller|exoclick|adsterra|hilltopads|clickadu|acscdn|monetag|juicyads|trafficjunky|doubleclick|googlesyndication|adservice|histats|amung\.us|mc\.yandex|disable-devtool|devtools-detector|popunder|betteradsystem|highperformanceformat|profitablegate|topcreativeformat|alwingulla|a-ads|tsyndicate|realsrv|pushame|notifpush|onclickalgo|onclickmax|onclkds)/i;

const AD_INLINE_PATTERN =
  /(?:popunder|popads|popcash|disable-devtool|devtools-detector|adsterra|propellerads|new\s+Function\s*\([^)]*debugger|atob\s*\([^)]*pop)/i;

export function buildProxyPath(
  type: 'movie' | 'tv',
  id: string,
  season?: string,
  episode?: string,
): string {
  // Always validate via playerUrl so no malformed or injected params enter the proxy route.
  playerUrl(type, id, season, episode);
  const params = new URLSearchParams({ type, id });
  if (season !== undefined) params.set('season', season);
  if (episode !== undefined) params.set('episode', episode);
  return `/api/streaming/proxy?${params.toString()}`;
}

/**
 * Extracts direct HLS (.m3u8) or MP4 (.mp4) streams and WebVTT subtitles from embed HTML.
 */
export function extractStreamsFromHtml(html: string, baseOrigin: string): {
  hls?: string;
  mp4?: string;
  subtitles: SubtitleTrack[];
  nestedEmbed?: string;
} {
  const resolveUrl = (raw: string): string | null => {
    const cleaned = raw.replace(/\\\//g, '/').replace(/&amp;/g, '&').trim();
    if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('javascript:')) return null;
    try {
      const parsed = new URL(cleaned, baseOrigin);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      if (AD_DOMAIN_PATTERN.test(parsed.hostname)) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  };

  let hls: string | undefined;
  let mp4: string | undefined;
  const subtitles: SubtitleTrack[] = [];
  const seenSubs = new Set<string>();

  // 1. Direct .m3u8 URLs
  const m3u8Matches = html.match(/https?:\\?\/\\?\/[^\s"'<>\\`]+?\.m3u8(?:\?[^\s"'<>\\`]*)?/gi) || [];
  for (const match of m3u8Matches) {
    const url = resolveUrl(match);
    if (url) {
      hls = url;
      break;
    }
  }

  // 2. Direct .mp4 URLs (ignore tiny ad/preview clips)
  const mp4Matches = html.match(/https?:\\?\/\\?\/[^\s"'<>\\`]+?\.mp4(?:\?[^\s"'<>\\`]*)?/gi) || [];
  for (const match of mp4Matches) {
    const url = resolveUrl(match);
    if (url && !/(?:trailer|preview|intro|ad_|ads\/)/i.test(url)) {
      mp4 = url;
      break;
    }
  }

  // 3. Subtitle tracks (.vtt)
  const vttMatches = html.match(/https?:\\?\/\\?\/[^\s"'<>\\`]+?\.vtt(?:\?[^\s"'<>\\`]*)?/gi) || [];
  for (const match of vttMatches) {
    const url = resolveUrl(match);
    if (url && !seenSubs.has(url)) {
      seenSubs.add(url);
      const isPt = /(?:pt|por|br|portug)/i.test(url);
      const isEn = /(?:en|eng|english)/i.test(url);
      subtitles.push({
        label: isPt ? 'Português' : isEn ? 'English' : `Legenda ${subtitles.length + 1}`,
        lang: isPt ? 'pt' : isEn ? 'en' : 'und',
        src: url,
      });
    }
  }

  // 4. Optional nested iframe player URL on trusted/same host
  let nestedEmbed: string | undefined;
  const iframeMatch = /<iframe[^>]+src=["']([^"']+)["'][^>]*>/i.exec(html);
  if (iframeMatch?.[1]) {
    const candidate = resolveUrl(iframeMatch[1]);
    if (candidate) {
      try {
        const candidateOrigin = new URL(candidate).origin;
        if (candidateOrigin === new URL(baseOrigin).origin) {
          nestedEmbed = candidate;
        }
      } catch {
        // ignore invalid URL
      }
    }
  }

  return { hls, mp4, subtitles, nestedEmbed };
}

const BOT_CHALLENGE_PATTERN =
  /(?:cf-browser-verification|challenges\.cloudflare\.com|just a moment\.\.\.|sanbox\.php|acesso bloqueado|access denied|attention required!\s*\|\s*cloudflare)/i;

/**
 * Layer 1: Attempts to resolve a direct .m3u8 / .mp4 stream + .vtt subtitles.
 * Layer 2: Uses the sanitizing reverse proxy ONLY when the server IP can actually fetch valid embed HTML.
 * Layer 3 (Instant silent fallback): If the provider blocks datacenter/serverless IPs or serves an anti-bot
 * challenge, returns mode='direct' so the client immediately loads the functional embed without sandbox
 * (avoiding black screens or 502 loops).
 */
export async function resolveStream(
  type: 'movie' | 'tv',
  id: string,
  season?: string,
  episode?: string,
): Promise<ResolvedStream> {
  const directUrl = playerUrl(type, id, season, episode);
  const proxyUrl = buildProxyPath(type, id, season, episode);
  const cacheKey = `${type}:${id}:${season ?? ''}:${episode ?? ''}`;

  const hit = resolveCache.get(cacheKey);
  if (hit && hit.expires > Date.now()) {
    return hit.value;
  }

  const baseOrigin = providerBase();
  const fetchUrl = directUrl.split('#')[0];

  const directFallback: ResolvedStream = {
    mode: 'direct',
    streamUrl: directUrl,
    proxyUrl,
    directUrl,
    subtitles: [],
    server: 'warezcdn',
  };

  try {
    const response = await axios.get<string>(fetchUrl, {
      timeout: 5_000,
      responseType: 'text',
      maxContentLength: 2_000_000,
      validateStatus: (status) => status >= 200 && status < 500,
      headers: {
        ...BROWSER_HEADERS,
        Referer: `${baseOrigin}/`,
      },
    });

    const html = response.data;
    if (
      response.status >= 400 ||
      typeof html !== 'string' ||
      html.length < 120 ||
      BOT_CHALLENGE_PATTERN.test(html)
    ) {
      // Datacenter/serverless IP blocked or anti-bot challenge -> instant silent fallback to direct embed
      return directFallback;
    }

    let extracted = extractStreamsFromHtml(html, baseOrigin);

    // Follow at most 1 same-origin nested player iframe if no direct stream was found yet
    if (!extracted.hls && !extracted.mp4 && extracted.nestedEmbed) {
      try {
        const nestedRes = await axios.get<string>(extracted.nestedEmbed, {
          timeout: 4_000,
          responseType: 'text',
          maxContentLength: 2_000_000,
          headers: {
            ...BROWSER_HEADERS,
            Referer: fetchUrl,
          },
        });
        if (typeof nestedRes.data === 'string' && nestedRes.data && !BOT_CHALLENGE_PATTERN.test(nestedRes.data)) {
          extracted = extractStreamsFromHtml(nestedRes.data, baseOrigin);
        }
      } catch {
        // Ignore nested fetch failure and keep proxy/direct option
      }
    }

    const proxyOption: ResolvedStream = {
      mode: 'proxy',
      streamUrl: proxyUrl,
      proxyUrl,
      directUrl,
      subtitles: extracted.subtitles,
      server: 'warezcdn',
    };

    const resolved: ResolvedStream = extracted.hls
      ? {
          mode: 'hls',
          streamUrl: extracted.hls,
          proxyUrl,
          directUrl,
          subtitles: extracted.subtitles,
          server: 'warezcdn',
        }
      : extracted.mp4
        ? {
            mode: 'mp4',
            streamUrl: extracted.mp4,
            proxyUrl,
            directUrl,
            subtitles: extracted.subtitles,
            server: 'warezcdn',
          }
        : proxyOption;

    if (resolveCache.size >= 150) {
      resolveCache.delete(resolveCache.keys().next().value!);
    }
    resolveCache.set(cacheKey, { expires: Date.now() + RESOLVE_TTL_MS, value: resolved });
    return resolved;
  } catch {
    // Provider rejected data-center/serverless IP or timed out -> instant silent fallback to direct embed
    return directFallback;
  }
}

/**
 * Scriptlet injected into proxied embed HTML.
 * Blocks popups, popunders, top-level redirects, and transparent clickjack overlays,
 * while preserving allow-same-origin, localStorage, MSE and video playback controls.
 * Also forwards Escape / TV Back keys to the parent frame so users are never trapped.
 */
const SHIELD_SCRIPT = `<style data-kkm-shield>
  iframe[src*="pop"], iframe[src*="ad"], ins.adsbygoogle, [id*="ad-overlay"], [class*="popunder"] {
    display: none !important;
    pointer-events: none !important;
  }
</style>
<script data-kkm-shield>
(function () {
  'use strict';
  // 1. Block window.open popups & popunders
  try {
    Object.defineProperty(window, 'open', {
      value: function () { return null; },
      writable: false,
      configurable: false
    });
  } catch (e) {
    window.open = function () { return null; };
  }

  // 2. Neutralize target="_blank" hijack links and top-level redirects
  document.addEventListener('click', function (ev) {
    var target = ev.target;
    var anchor = target && target.closest ? target.closest('a[href]') : null;
    if (anchor) {
      var href = anchor.getAttribute('href') || '';
      var isExternal = /^https?:/i.test(href) && href.indexOf(location.origin) !== 0;
      if (anchor.target === '_blank' || anchor.target === '_top' || isExternal) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
      }
    }
  }, true);

  // 3. Neutralize transparent full-screen clickjack overlays without touching media/player controls
  function isMediaNode(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = el.tagName;
    if (tag === 'VIDEO' || tag === 'AUDIO' || tag === 'IFRAME' || tag === 'CANVAS') return true;
    if (el.querySelector && el.querySelector('video, audio, iframe, canvas')) return true;
    var cls = typeof el.className === 'string' ? el.className : '';
    if (/(?:jw-|plyr|vjs-|video-js|player|controls|play-btn|subtitle|caption)/i.test(cls)) return true;
    return false;
  }

  function sweepOverlays() {
    try {
      var vw = window.innerWidth || 1;
      var vh = window.innerHeight || 1;
      var nodes = document.querySelectorAll('div, a, section, aside');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        if (isMediaNode(el)) continue;
        var st = getComputedStyle(el);
        if ((st.position === 'fixed' || st.position === 'absolute') && st.pointerEvents !== 'none') {
          var z = parseInt(st.zIndex, 10) || 0;
          var r = el.getBoundingClientRect();
          var coversMost = r.width >= vw * 0.65 && r.height >= vh * 0.65;
          var isTransparent = st.opacity === '0' || st.backgroundColor === 'rgba(0, 0, 0, 0)' || st.backgroundColor === 'transparent';
          if (z >= 100 && coversMost && isTransparent && (el.innerText || '').trim().length < 20) {
            el.style.setProperty('pointer-events', 'none', 'important');
            el.style.setProperty('display', 'none', 'important');
          }
        }
      }
    } catch (e) {}
  }

  var sweepTimer = 0;
  function scheduleSweep() {
    if (sweepTimer) return;
    sweepTimer = setTimeout(function () { sweepTimer = 0; sweepOverlays(); }, 250);
  }

  if (typeof MutationObserver !== 'undefined') {
    var mo = new MutationObserver(scheduleSweep);
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
  window.addEventListener('DOMContentLoaded', sweepOverlays);
  window.addEventListener('load', sweepOverlays);

  // 4. Forward Back / Escape / TV Remote keys to parent so focus is never trapped in iframe
  window.addEventListener('keydown', function (ev) {
    var k = ev.key;
    var c = ev.keyCode;
    if (k === 'Escape' || k === 'GoBack' || k === 'BrowserBack' || k === 'Back' || c === 27 || c === 461 || c === 10009) {
      try { window.parent.postMessage({ type: 'kkm-player-back' }, '*'); } catch (e) {}
    }
  }, true);
})();
</script>`;

/**
 * Layer 2: Sanitizes upstream embed HTML by removing ad scripts/iframes,
 * adding <base> for relative assets, and injecting the anti-popup/overlay shield.
 */
export function sanitizeEmbedHtml(html: string, baseOrigin: string): string {
  let clean = html;

  // Strip ad-network <script src="..."> tags
  clean = clean.replace(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>[\s\S]*?<\/script>/gi, (full, src) => {
    return AD_DOMAIN_PATTERN.test(src) ? '<!-- kkm-blocked-script -->' : full;
  });

  // Strip inline ad/popunder/anti-devtools <script> blocks
  clean = clean.replace(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi, (full, body) => {
    return AD_INLINE_PATTERN.test(body) ? '<!-- kkm-blocked-inline -->' : full;
  });

  // Strip ad-network or zero-dimension tracking <iframe> tags
  clean = clean.replace(/<iframe\b([^>]*)>[\s\S]*?<\/iframe>/gi, (full, attrs) => {
    const srcMatch = /\bsrc=["']([^"']+)["']/i.exec(attrs);
    if (srcMatch?.[1] && AD_DOMAIN_PATTERN.test(srcMatch[1])) {
      return '<!-- kkm-blocked-iframe -->';
    }
    if (/\b(?:width|height)=["']?0["']?/i.test(attrs)) {
      return '<!-- kkm-blocked-tracker -->';
    }
    return full;
  });

  // Ensure <base href="..."> is set so relative assets and MSE workers load cleanly
  const safeBase = `${baseOrigin.replace(/\/+$/, '')}/`;
  const hasBase = /<base\b/i.test(clean);
  const headInjection = `${hasBase ? '' : `<base href="${safeBase}">`}\n${SHIELD_SCRIPT}`;

  if (/<head\b[^>]*>/i.test(clean)) {
    clean = clean.replace(/<head\b[^>]*>/i, (match) => `${match}\n${headInjection}`);
  } else if (/<html\b[^>]*>/i.test(clean)) {
    clean = clean.replace(/<html\b[^>]*>/i, (match) => `${match}\n<head>${headInjection}</head>`);
  } else {
    clean = `<!doctype html><html><head>${headInjection}</head><body>${clean}</body></html>`;
  }

  return clean;
}

export function buildLiveProxyPath(type: 'channel' | 'event', targetUrl: string): string {
  const safe = sanitizeProviderPlaybackUrl(targetUrl, false);
  if (!safe) throw new CatalogError('Endereço de transmissão inválido.', 400);
  const params = new URLSearchParams({ type, url: safe.split('#')[0] });
  return `/api/streaming/proxy?${params.toString()}`;
}

export async function resolveLiveStream(type: 'channel' | 'event', rawUrl: string): Promise<ResolvedStream> {
  const directUrl = sanitizeProviderPlaybackUrl(rawUrl, false);
  if (!directUrl) throw new CatalogError('Endereço de transmissão inválido.', 400);
  const proxyUrl = buildLiveProxyPath(type, directUrl);
  const fetchUrl = directUrl.split('#')[0];
  const cacheKey = `${type}:${fetchUrl}`;

  const hit = resolveCache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.value;

  const baseOrigin = providerBase();
  const directFallback: ResolvedStream = {
    mode: 'direct',
    streamUrl: directUrl,
    proxyUrl,
    directUrl,
    subtitles: [],
    server: 'warezcdn',
  };

  try {
    const response = await axios.get<string>(fetchUrl, {
      timeout: 5_000,
      responseType: 'text',
      maxContentLength: 2_000_000,
      validateStatus: (status) => status >= 200 && status < 500,
      headers: { ...BROWSER_HEADERS, Referer: `${baseOrigin}/` },
    });

    const html = response.data;
    if (response.status >= 400 || typeof html !== 'string' || html.length < 120 || BOT_CHALLENGE_PATTERN.test(html)) {
      return directFallback;
    }

    let extracted = extractStreamsFromHtml(html, baseOrigin);
    if (!extracted.hls && !extracted.mp4 && extracted.nestedEmbed) {
      try {
        const nestedRes = await axios.get<string>(extracted.nestedEmbed, {
          timeout: 4_000,
          responseType: 'text',
          maxContentLength: 2_000_000,
          headers: { ...BROWSER_HEADERS, Referer: fetchUrl },
        });
        if (typeof nestedRes.data === 'string' && nestedRes.data && !BOT_CHALLENGE_PATTERN.test(nestedRes.data)) {
          extracted = extractStreamsFromHtml(nestedRes.data, baseOrigin);
        }
      } catch {
        // Keep proxy/direct option
      }
    }

    const resolved: ResolvedStream = extracted.hls
      ? { mode: 'hls', streamUrl: extracted.hls, proxyUrl, directUrl, subtitles: extracted.subtitles, server: 'warezcdn' }
      : extracted.mp4
        ? { mode: 'mp4', streamUrl: extracted.mp4, proxyUrl, directUrl, subtitles: extracted.subtitles, server: 'warezcdn' }
        : { mode: 'proxy', streamUrl: proxyUrl, proxyUrl, directUrl, subtitles: extracted.subtitles, server: 'warezcdn' };

    if (resolveCache.size >= 150) resolveCache.delete(resolveCache.keys().next().value!);
    resolveCache.set(cacheKey, { expires: Date.now() + 2 * 60_000, value: resolved });
    return resolved;
  } catch {
    return directFallback;
  }
}

export async function fetchSanitizedLiveEmbed(rawUrl: string): Promise<{ html: string; status: number }> {
  const directUrl = sanitizeProviderPlaybackUrl(rawUrl, false);
  if (!directUrl) throw new CatalogError('Endereço de transmissão inválido.', 400);
  const baseOrigin = providerBase();
  const fetchUrl = directUrl.split('#')[0];

  try {
    const response = await axios.get<string>(fetchUrl, {
      timeout: 8_000,
      responseType: 'text',
      maxContentLength: 2_500_000,
      validateStatus: (status) => status >= 200 && status < 500,
      headers: { ...BROWSER_HEADERS, Referer: `${baseOrigin}/` },
    });
    if (response.status >= 400 || typeof response.data !== 'string') {
      throw new CatalogError('Transmissão temporariamente indisponível.', 502);
    }
    return { html: sanitizeEmbedHtml(response.data, baseOrigin), status: 200 };
  } catch (error) {
    if (error instanceof CatalogError) throw error;
    throw new CatalogError('Não foi possível carregar a transmissão.', 502);
  }
}

/**
 * Fetches and sanitizes the embed HTML from the configured provider.
 */
export async function fetchSanitizedEmbed(
  type: 'movie' | 'tv',
  id: string,
  season?: string,
  episode?: string,
): Promise<{ html: string; status: number }> {
  const directUrl = playerUrl(type, id, season, episode);
  const baseOrigin = providerBase();
  const fetchUrl = directUrl.split('#')[0];

  try {
    const response = await axios.get<string>(fetchUrl, {
      timeout: 8_000,
      responseType: 'text',
      maxContentLength: 2_500_000,
      validateStatus: (status) => status >= 200 && status < 500,
      headers: {
        ...BROWSER_HEADERS,
        Referer: `${baseOrigin}/`,
      },
    });

    if (response.status >= 400 || typeof response.data !== 'string') {
      throw new CatalogError('Player temporariamente indisponível no provedor.', 502);
    }

    return {
      html: sanitizeEmbedHtml(response.data, baseOrigin),
      status: 200,
    };
  } catch (error) {
    if (error instanceof CatalogError) throw error;
    throw new CatalogError('Não foi possível carregar o player sanitizado.', 502);
  }
}
