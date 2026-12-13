import { useEffect } from 'react';
import { atLeftEdge, nextIndex, remoteKey, type Direction, type Rect } from '../tv/navigation';

const FOCUSABLE_SELECTOR = 'a[href], button, input, select, textarea, iframe, [tabindex="0"]';

interface CachedTarget {
  el: HTMLElement;
  rect: Rect;
}

function isFocusable(el: HTMLElement): boolean {
  if (el.tabIndex < 0) return false;
  if (el.matches(':disabled, [aria-disabled="true"], .shelf-rail, .skip-link')) return false;
  if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
  // Use offsetParent/offsetWidth instead of getComputedStyle to avoid forced style recalc
  if (el.offsetWidth === 0 && el.offsetHeight === 0 && el.tagName !== 'IFRAME') return false;
  return true;
}

export function useTVNavigation(enabled: boolean, route: string, onBack: () => void, onMenu?: () => void) {
  useEffect(() => {
    document.documentElement.classList.toggle('tv-mode', enabled);
    if (!enabled) return;

    const prefersReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const getScope = (): HTMLElement | Document => {
      const dialogs = document.querySelectorAll<HTMLElement>('dialog[open], [aria-modal="true"]');
      return dialogs[dialogs.length - 1] || document;
    };

    // Cached layout snapshot — invalidated ONLY on DOM mutation, resize, or scroll
    let cacheValid = false;
    let cachedScope: HTMLElement | Document | null = null;
    let cachedTargets: CachedTarget[] = [];

    const invalidateCache = () => {
      cacheValid = false;
    };

    const getTargets = (): CachedTarget[] => {
      const currentScope = getScope();
      if (cacheValid && cachedScope === currentScope) {
        return cachedTargets;
      }
      const nodes = Array.from(currentScope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      const results: CachedTarget[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        // Skip collapsed TV rail items when browsing page content so D-Pad stays on content until left edge
        if (currentScope === document && el.closest('.tv-rail:not(.expanded)')) continue;
        if (!isFocusable(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        results.push({ el, rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } });
      }
      cachedScope = currentScope;
      cachedTargets = results;
      cacheValid = true;
      return results;
    };

    const focusElement = (el?: HTMLElement) => {
      if (!el) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView({
        block: 'nearest',
        inline: 'center',
        behavior: prefersReduced() ? 'auto' : 'smooth',
      });
      // Scroll changes bounding rects; invalidate lazily on next keypress
      invalidateCache();
    };

    // Track last focused element inside #page-content so closing PlayerModal/SettingsModal restores focus to the card
    let lastContentFocus: HTMLElement | null = null;
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('#page-content') && target.id !== 'page-content' && isFocusable(target)) {
        lastContentFocus = target;
      }
    };

    const recover = () => {
      const scope = getScope();
      const items = getTargets();
      const active = document.activeElement as HTMLElement | null;
      const inCollapsedRail = Boolean(active?.closest('.tv-rail.collapsed'));
      if (!active || active === document.body || inCollapsedRail || !items.some((item) => item.el === active)) {
        if (scope === document && lastContentFocus?.isConnected && isFocusable(lastContentFocus)) {
          focusElement(lastContentFocus);
          return;
        }
        const preferred = items.find((item) => item.el.closest('#page-content')) || items[0];
        focusElement(preferred?.el);
      }
    };

    const frame = requestAnimationFrame(recover);
    let recoverFrame = 0;
    const scheduleRecover = () => {
      if (recoverFrame) cancelAnimationFrame(recoverFrame);
      recoverFrame = requestAnimationFrame(() => {
        recoverFrame = 0;
        invalidateCache();
        recover();
      });
    };

    const observer = new MutationObserver(() => {
      invalidateCache();
      const active = document.activeElement as HTMLElement | null;
      const scope = getScope();
      if (!active || active === document.body || !active.isConnected || !scope.contains(active) || active.closest('.tv-rail.collapsed')) {
        scheduleRecover();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'aria-modal', 'class'] });

    const onDialogClose = () => scheduleRecover();
    const onFocusOut = () => {
      scheduleRecover();
    };

    document.addEventListener('close', onDialogClose, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('resize', invalidateCache, { passive: true });
    window.addEventListener('scroll', invalidateCache, { passive: true, capture: true });

    const handler = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.defaultPrevented) return;
      const key = remoteKey(event.key, event.keyCode);
      const active = document.activeElement as HTMLElement | null;

      // The expanded rail owns dismissal and focus restoration; never navigate behind it
      if (active?.closest('.tv-rail.expanded') && ['Escape', 'ArrowRight'].includes(key)) return;

      if (key === 'Escape') {
        if (active?.matches('input, textarea, select') || active?.isContentEditable) {
          active.blur();
          event.preventDefault();
          return;
        }
        const scope = getScope();
        if (scope !== document) {
          event.preventDefault();
          event.stopPropagation();
          if (scope instanceof HTMLDialogElement) {
            scope.dispatchEvent(new Event('cancel', { cancelable: true }));
          } else {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          }
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) onBack();
        return;
      }

      // Native inputs/selects retain their own directional editing
      if (
        active?.isContentEditable ||
        active?.matches('textarea') ||
        (active?.matches('input') && ['ArrowLeft', 'ArrowRight', 'Enter'].includes(key)) ||
        (active?.matches('select') && ['ArrowUp', 'ArrowDown', 'Enter'].includes(key))
      ) {
        return;
      }

      if (key === 'Enter') {
        if (active?.tagName === 'IFRAME') {
          if (!event.repeat && window.KKMoviesTV?.tapCenter) {
            event.preventDefault();
            event.stopPropagation();
            window.KKMoviesTV.tapCenter();
          }
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) active?.click();
        return;
      }

      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();

      if (key === 'ArrowUp' && active?.tagName === 'IFRAME') {
        const toolbarBtn = getScope().querySelector<HTMLElement>('.player-toolbar button');
        if (toolbarBtn) {
          focusElement(toolbarBtn);
          return;
        }
      }

      if (!active) {
        recover();
        return;
      }

      // Fast path: O(1) horizontal navigation inside structured [data-tv-row] containers
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const row = active.closest<HTMLElement>('[data-tv-row]');
        if (row) {
          const rowItems = Array.from(row.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
            (el) => isFocusable(el) && !el.closest('[data-tv-row]')?.isSameNode(active),
          );
          const idx = rowItems.indexOf(active);
          if (idx >= 0) {
            if (key === 'ArrowRight') {
              if (idx + 1 < rowItems.length) {
                focusElement(rowItems[idx + 1]);
              }
              return;
            }
            if (key === 'ArrowLeft') {
              if (idx > 0) {
                focusElement(rowItems[idx - 1]);
              } else if (onMenu && getScope() === document) {
                onMenu();
              }
              return;
            }
          }
        }
      }

      // Spatial navigation using cached rects (zero layout thrashing)
      const items = getTargets();
      const activeEntry = items.find((item) => item.el === active);
      if (!activeEntry) {
        recover();
        return;
      }

      const candidates = items.filter(
        (item) => item.el !== active && !active.contains(item.el) && !item.el.contains(active),
      );

      if (
        key === 'ArrowLeft' &&
        onMenu &&
        getScope() === document &&
        atLeftEdge(
          activeEntry.rect,
          candidates.map((c) => c.rect),
        )
      ) {
        onMenu();
        return;
      }

      const index = nextIndex(
        activeEntry.rect,
        candidates.map((c) => c.rect),
        key as Direction,
      );
      if (index >= 0) {
        focusElement(candidates[index].el);
      }
    };

    document.addEventListener('keydown', handler, true);
    return () => {
      cancelAnimationFrame(frame);
      if (recoverFrame) cancelAnimationFrame(recoverFrame);
      observer.disconnect();
      document.removeEventListener('close', onDialogClose, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('resize', invalidateCache);
      window.removeEventListener('scroll', invalidateCache, true);
      document.removeEventListener('keydown', handler, true);
      document.documentElement.classList.remove('tv-mode');
    };
  }, [enabled, route, onBack, onMenu]);
}
