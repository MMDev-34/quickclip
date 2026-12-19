import { flushSync } from 'react-dom';
import type { ThemeMode } from '../components/HomeWorkspace';

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

export function getOriginFromEvent(
  event?: { currentTarget?: EventTarget | null; clientX?: number; clientY?: number }
): ThemeTransitionOrigin {
  const target = event?.currentTarget;
  if (target instanceof HTMLElement) {
    const rect = target.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    }
  }
  if (typeof event?.clientX === 'number' && typeof event?.clientY === 'number') {
    return { x: event.clientX, y: event.clientY };
  }
  return {
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
  };
}

let activeTransition: ViewTransition | null = null;
let cleanupTimer: number | null = null;
let softTimer: number | null = null;

function applyThemeToDom(next: ThemeMode) {
  const root = document.documentElement;
  const shouldBeDark = next === 'dark';
  if (root.classList.contains('dark') !== shouldBeDark) {
    root.classList.toggle('dark', shouldBeDark);
  }
  if (root.style.colorScheme !== next) {
    root.style.colorScheme = next;
  }
  try {
    localStorage.setItem('quickclip-theme', next);
  } catch {
    // ignore storage failures
  }
}

function clearSwitchingClass() {
  if (cleanupTimer !== null) {
    window.clearTimeout(cleanupTimer);
    cleanupTimer = null;
  }
  document.documentElement.classList.remove('qc-theme-switching');
}

function runSoftFallback(next: ThemeMode, setTheme: (mode: ThemeMode) => void) {
  const root = document.documentElement;
  clearSwitchingClass();
  if (softTimer !== null) {
    window.clearTimeout(softTimer);
    softTimer = null;
  }
  root.classList.add('qc-theme-soft');
  // Force style resolution so the browser interpolates from the current theme
  void root.offsetWidth;
  applyThemeToDom(next);
  setTheme(next);
  softTimer = window.setTimeout(() => {
    root.classList.remove('qc-theme-soft');
    softTimer = null;
  }, 380);
}

/**
 * Expands the newly selected theme radially from the clicked control using
 * a pure compositor-thread clip-path animation (no filter recomposition).
 * Falls back to a smooth CSS color cross-fade when View Transitions are unavailable.
 */
export function runThemeTransition(
  next: ThemeMode,
  current: ThemeMode,
  setTheme: (mode: ThemeMode) => void,
  origin?: ThemeTransitionOrigin
) {
  if (next === current) return;

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (prefersReducedMotion) {
    clearSwitchingClass();
    applyThemeToDom(next);
    setTheme(next);
    return;
  }

  const supportsViewTransition =
    typeof document !== 'undefined' &&
    typeof document.startViewTransition === 'function';

  if (!supportsViewTransition) {
    runSoftFallback(next, setTheme);
    return;
  }

  // Cancel any in-flight transition cleanly so rapid toggling never stalls
  if (activeTransition && typeof activeTransition.skipTransition === 'function') {
    try {
      activeTransition.skipTransition();
    } catch {
      // ignore
    }
    activeTransition = null;
  }

  if (softTimer !== null) {
    window.clearTimeout(softTimer);
    softTimer = null;
    document.documentElement.classList.remove('qc-theme-soft');
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const x = Math.round((origin?.x ?? vw / 2) * 10) / 10;
  const y = Math.round((origin?.y ?? vh / 2) * 10) / 10;
  // +2px margin guarantees full corner coverage at fractional device pixel ratios
  const endRadius =
    Math.ceil(Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y))) + 2;

  const root = document.documentElement;
  root.classList.add('qc-theme-switching');

  // Safety guard so switching class can never remain stuck if a browser drops callbacks
  if (cleanupTimer !== null) {
    window.clearTimeout(cleanupTimer);
  }
  cleanupTimer = window.setTimeout(() => {
    if (activeTransition === transition) {
      activeTransition = null;
    }
    clearSwitchingClass();
  }, 900);

  let transition: ViewTransition;
  try {
    transition = document.startViewTransition(() => {
      flushSync(() => {
        applyThemeToDom(next);
        setTheme(next);
      });
    });
  } catch {
    runSoftFallback(next, setTheme);
    return;
  }

  activeTransition = transition;
  const duration = 640;
  const easing = 'cubic-bezier(0.4, 0, 0.2, 1)';

  transition.ready
    .then(() => {
      if (activeTransition !== transition) return;
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${endRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration,
          easing,
          fill: 'both',
          pseudoElement: '::view-transition-new(root)',
        }
      );
    })
    .catch(() => {
      if (activeTransition === transition) {
        activeTransition = null;
        clearSwitchingClass();
      }
    });

  transition.finished
    .finally(() => {
      if (activeTransition === transition) {
        activeTransition = null;
        clearSwitchingClass();
      }
    })
    .catch(() => {
      if (activeTransition === transition) {
        activeTransition = null;
        clearSwitchingClass();
      }
    });
}
