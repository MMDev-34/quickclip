import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import {
  clamp,
  hull,
  poly,
  r2,
  reducedMotion,
  rrect,
  spring,
  stepS,
  type Pt2,
} from '../lib/hairlineIso';

interface HairlineProfileAvatarProps {
  initials: string;
  size?: 'sm' | 'lg';
  /** Keeps layers fanned with Cobalt highlight stroke when the profile popover is open */
  active?: boolean;
}

const VIEW_SIZE = 64;
const HALF = 19;
const CORNER_R = 7.6;
const SLAB_THICK_X = 1.15;
const SLAB_THICK_Y = 1.35;

/** Pre-built rounded-hull geometry for a single crisp isometric-stacked plate */
function buildPlatePaths(half: number, radius: number, inset: number) {
  const outer = rrect(-half, -half, half, half, radius, 4);
  const frontPts: Pt2[] = outer.map((s) => [s.u, s.v]);
  const backPts: Pt2[] = outer.map((s) => [s.u + SLAB_THICK_X, s.v + SLAB_THICK_Y]);
  const slabHull = poly(hull(frontPts.concat(backPts)));
  const faceOutline = poly(frontPts);

  const inner = rrect(
    -half + inset,
    -half + inset,
    half - inset,
    half - inset,
    Math.max(1.5, radius - inset),
    4
  );
  const innerOutline = poly(inner.map((s) => [s.u, s.v]));

  return { slabHull, faceOutline, innerOutline };
}

/**
 * Interactive Hairline-style stacked identity stamp.
 * Three precision rounded plates fan apart with damped spring physics on hover,
 * press down like a mechanical keycap on click, and track pointer tilt smoothly.
 */
export function HairlineProfileAvatar({
  initials,
  size = 'sm',
  active = false,
}: HairlineProfileAvatarProps) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const baseRef = useRef<SVGGElement>(null);
  const midRef = useRef<SVGGElement>(null);
  const topRef = useRef<SVGGElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const topSilRef = useRef<SVGPathElement>(null);
  const topCreaseRef = useRef<SVGPathElement>(null);
  const midSilRef = useRef<SVGPathElement>(null);
  const topFaceRef = useRef<SVGPathElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const ticksRef = useRef<SVGGElement>(null);

  const activeRef = useRef(active);
  const hoveredRef = useRef(false);
  const pressedRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number>(0);

  // Damped Hairline spring bank:
  // lift = layer separation, tiltX/tiltY = pointer parallax, press = keycap compression
  const springsRef = useRef({
    lift: spring(active ? 0.92 : 0.42, { k: 190, c: 20, m: 1, eps: 0.002 }),
    tiltX: spring(0, { k: 180, c: 22, m: 1, eps: 0.004 }),
    tiltY: spring(0, { k: 180, c: 22, m: 1, eps: 0.004 }),
    accent: spring(active ? 1 : 0, { k: 220, c: 24, m: 1, eps: 0.004 }),
  });

  const plate = useMemo(() => buildPlatePaths(HALF, CORNER_R, 2.75), []);

  function applyTransforms() {
    const s = springsRef.current;
    const lift = s.lift.x;
    const tx = s.tiltX.x;
    const ty = s.tiltY.x;
    const acc = clamp(s.accent.x, 0, 1);

    // Isometric layer spread vector (down-right extrusion around canvas center 32,32)
    const stepX = 3.15 * lift;
    const stepY = 3.45 * lift;

    // Slight centering offset keeps the whole stack visually balanced at every lift
    const cx = VIEW_SIZE / 2 - SLAB_THICK_X * 0.5;
    const cy = VIEW_SIZE / 2 - SLAB_THICK_Y * 0.5;

    const baseX = cx + stepX - tx * 0.45;
    const baseY = cy + stepY - ty * 0.45;

    const midX = cx + tx * 0.2;
    const midY = cy + ty * 0.2;

    const topX = cx - stepX + tx;
    const topY = cy - stepY + ty;

    // Subtle rotation gives the stamp a crisp physical lean toward the pointer
    const rot = r2(tx * 1.15);

    if (baseRef.current) {
      baseRef.current.setAttribute(
        'transform',
        `translate(${r2(baseX)} ${r2(baseY)}) rotate(${r2(-rot * 0.35)})`
      );
    }
    if (midRef.current) {
      midRef.current.setAttribute(
        'transform',
        `translate(${r2(midX)} ${r2(midY)}) rotate(${r2(rot * 0.25)})`
      );
    }
    if (topRef.current) {
      topRef.current.setAttribute(
        'transform',
        `translate(${r2(topX)} ${r2(topY)}) rotate(${rot})`
      );
    }

    // Sync HTML initials overlay exactly onto the top plate center so text stays razor sharp
    if (labelRef.current) {
      const pctX = ((topX - VIEW_SIZE / 2) / VIEW_SIZE) * 100;
      const pctY = ((topY - VIEW_SIZE / 2) / VIEW_SIZE) * 100;
      labelRef.current.style.transform = `translate(${r2(pctX)}%, ${r2(pctY)}%) rotate(${rot}deg)`;
    }

    // Accent dot gently scales in on hover/open
    if (dotRef.current) {
      const dotR = r2(1.45 + acc * 0.45);
      dotRef.current.setAttribute('r', `${dotR}`);
    }

    // Precision corner registration ticks gently appear as layers fan apart
    if (ticksRef.current) {
      ticksRef.current.style.opacity = `${r2(0.15 + acc * 0.85)}`;
    }

    const engaged = hoveredRef.current || activeRef.current;
    if (topSilRef.current) {
      topSilRef.current.classList.toggle('hi', engaged);
    }
    if (topCreaseRef.current) {
      topCreaseRef.current.classList.toggle('hi', engaged);
      topCreaseRef.current.classList.toggle('lo', !engaged);
    }
    if (topFaceRef.current) {
      topFaceRef.current.style.fill = engaged
        ? 'var(--qc-accent-subtle)'
        : 'var(--hairline-plate)';
    }
    if (midSilRef.current) {
      midSilRef.current.classList.toggle('hi', activeRef.current);
    }
    if (labelRef.current) {
      labelRef.current.style.color = engaged ? 'var(--qc-accent)' : 'var(--qc-fg)';
    }
  }

  function startLoop() {
    if (rafRef.current !== null) return;
    lastTsRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - lastTsRef.current) / 1000));
      lastTsRef.current = now;

      const s = springsRef.current;
      const m1 = stepS(s.lift, dt);
      const m2 = stepS(s.tiltX, dt);
      const m3 = stepS(s.tiltY, dt);
      const m4 = stepS(s.accent, dt);

      applyTransforms();

      if (m1 || m2 || m3 || m4) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }

  function syncTargets() {
    const s = springsRef.current;
    if (pressedRef.current) {
      s.lift.t = 0.08;
      s.accent.t = 1;
    } else if (activeRef.current) {
      s.lift.t = hoveredRef.current ? 1.12 : 0.94;
      s.accent.t = 1;
    } else if (hoveredRef.current) {
      s.lift.t = 1.04;
      s.accent.t = 1;
    } else {
      s.lift.t = 0.42;
      s.accent.t = 0;
    }

    if (reducedMotion()) {
      s.lift.x = s.lift.t;
      s.tiltX.x = s.tiltX.t;
      s.tiltY.x = s.tiltY.t;
      s.accent.x = s.accent.t;
      applyTransforms();
      return;
    }

    startLoop();
  }

  useEffect(() => {
    activeRef.current = active;
    syncTargets();
  }, [active]);

  useEffect(() => {
    // Subtle tactile mount settle on first appearance (no looping motion)
    if (!reducedMotion()) {
      springsRef.current.lift.x = activeRef.current ? 0.65 : 0.14;
      applyTransforms();
      startLoop();
    } else {
      applyTransforms();
    }
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  function handlePointerMove(e: ReactPointerEvent<HTMLSpanElement>) {
    const el = containerRef.current;
    if (!el || reducedMotion()) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    const ny = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
    springsRef.current.tiltX.t = nx * 2.15;
    springsRef.current.tiltY.t = ny * 2.15;
    startLoop();
  }

  function handlePointerEnter() {
    hoveredRef.current = true;
    syncTargets();
  }

  function handlePointerLeave() {
    hoveredRef.current = false;
    pressedRef.current = false;
    springsRef.current.tiltX.t = 0;
    springsRef.current.tiltY.t = 0;
    syncTargets();
  }

  function handlePointerDown() {
    pressedRef.current = true;
    syncTargets();
  }

  function handlePointerUp() {
    pressedRef.current = false;
    syncTargets();
  }

  const sizeClass =
    size === 'lg'
      ? 'h-[52px] w-[52px] text-[13.5px]'
      : 'h-[40px] w-[40px] text-[10.5px]';

  return (
    <span
      ref={containerRef}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`relative inline-flex shrink-0 items-center justify-center select-none ${sizeClass}`}
      aria-hidden="true"
    >
      <svg
        viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
        className="qc-hl-svg h-full w-full"
        aria-hidden="true"
      >
        {/* Layer 0: Base anchored plate */}
        <g ref={baseRef}>
          <path d={plate.slabHull} className="cr lo" style={{ fill: 'var(--hairline-plate)' }} />
          <path d={plate.faceOutline} className="cr lo" />
        </g>

        {/* Layer 1: Middle stepped plate */}
        <g ref={midRef}>
          <path
            ref={midSilRef}
            d={plate.slabHull}
            className="sil"
            style={{ fill: 'var(--hairline-plate)' }}
          />
          <path d={plate.faceOutline} className="cr lo" />
        </g>

        {/* Layer 2: Hero top identity plate */}
        <g ref={topRef}>
          <path
            ref={topSilRef}
            d={plate.slabHull}
            className="sil"
            style={{ fill: 'var(--hairline-plate)' }}
          />
          <path
            ref={topFaceRef}
            d={plate.faceOutline}
            style={{
              fill: active ? 'var(--qc-accent-subtle)' : 'var(--hairline-plate)',
              stroke: 'none',
              transition: 'fill 180ms var(--ease-out)',
            }}
          />
          <path ref={topCreaseRef} d={plate.innerOutline} className="cr lo" />

          {/* Corner Hairline registration ticks */}
          <g ref={ticksRef} style={{ opacity: 0.15 }}>
            <path d={`M ${-HALF + 5} ${-HALF + 10.5} L ${-HALF + 5} ${-HALF + 5} L ${-HALF + 10.5} ${-HALF + 5}`} className="cr hi" />
            <path d={`M ${HALF - 5} ${HALF - 10.5} L ${HALF - 5} ${HALF - 5} L ${HALF - 10.5} ${HALF - 5}`} className="cr hi" />
          </g>

          {/* Precision cobalt identity pip centered along top hairline bevel */}
          <circle ref={dotRef} cx={0} cy={-HALF + 5.4} r={1.45} className="dot" />
        </g>
      </svg>

      {/* Crisp display initials synced to top Hairline plate center */}
      <span
        ref={labelRef}
        className="pointer-events-none absolute inset-0 flex items-center justify-center font-display font-semibold tracking-[0.04em] leading-none transition-colors duration-150"
        style={{
          willChange: 'transform',
          color: active ? 'var(--qc-accent)' : 'var(--qc-fg)',
        }}
      >
        {initials}
      </span>
    </span>
  );
}
