import { useEffect, useRef } from 'react';
import {
  Cam,
  circ,
  clamp,
  facing,
  fit,
  lerp,
  openPath,
  orientedSlab,
  poly,
  prism,
  proj,
  r2,
  rad,
  reducedMotion,
  ringAt,
  rings,
  rrect,
  seg,
  spring,
  stepS,
  type Pt2,
  type Pt3,
  type SpringState,
} from '../lib/hairlineIso';

export interface QuickClipFigureProps {
  /** Optional readout callback whenever the active element label changes */
  onRead?: (text: string) => void;
  /** Optional gentle looping tour until the user interacts */
  play?: boolean;
  /** Accessible label for the interactive figure */
  label?: string;
  className?: string;
}

function makeEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  parent?: Element
): SVGElementTagNameMap[K] {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(el);
  return el;
}

function setAttrs(el: Element, attrs: Record<string, string | number>) {
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
}

/**
 * Custom Hairline-style isometric animation specifically designed for QuickClip:
 * A campus laptop (back-left), central shared clipboard tray with 4 rippling
 * snippet cards, and a standing smartphone (front-right) linked by dashed sync lines.
 */
export function ClipboardSyncFigure({
  onRead,
  play = false,
  label = 'Interactive isometric diagram of a laptop, shared clipboard tray with four snippet cards, and phone syncing in real time',
  className = '',
}: QuickClipFigureProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const onReadRef = useRef(onRead);
  const playRef = useRef(play);
  onReadRef.current = onRead;
  playRef.current = play;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    // 2:1 isometric camera fitted to extreme lifted bounds
    const C = Cam(45, 0.5, 1.72);
    const bounds: Pt3[] = [
      [-92, 54, 0],
      [-98, 54, 48],
      [-48, 4, 0],
      [-34, -26, 0],
      [34, 26, 0],
      [0, -24, 42],
      [84, -36, 0],
      [84, -10, 56],
    ];
    fit(C, bounds, 200, 170);
    const P = proj(C);
    const front = facing(C);

    // Layer 1: Dashed sync routes strictly behind all opaque plates
    const linkLayer = makeEl('g', {}, svg);
    const linkLaptop = makeEl(
      'path',
      {
        class: 'dash',
        d: openPath([
          P(-50, 28, 0.3),
          P(-40, 28, 0.3),
          P(-40, 4, 0.3),
          P(-30, 4, 0.3),
        ]),
      },
      linkLayer
    );
    const linkPhone = makeEl(
      'path',
      {
        class: 'dash',
        d: openPath([
          P(30, -4, 0.3),
          P(46, -4, 0.3),
          P(46, -22, 0.3),
          P(56, -22, 0.3),
        ]),
      },
      linkLayer
    );

    // Ground anchor dots at link junctions
    const dotLap = makeEl('circle', { class: 'dot m', r: 1.7 }, linkLayer);
    const dotPho = makeEl('circle', { class: 'dot m', r: 1.7 }, linkLayer);
    const pLapDot = P(-40, 28, 0.3);
    const pPhoDot = P(46, -4, 0.3);
    setAttrs(dotLap, { cx: r2(pLapDot[0]), cy: r2(pLapDot[1]) });
    setAttrs(dotPho, { cx: r2(pPhoDot[0]), cy: r2(pPhoDot[1]) });

    // Layer 2: Lab Laptop (back-left: x in [-82, -50], y in [4, 52])
    const laptopGroup = makeEl('g', {}, svg);
    const [lapBaseOut, lapBaseIn] = rings(-82, 4, -50, 52, 4.5, 1.4, 5);
    const lapBaseP = prism(P, front, lapBaseOut, lapBaseIn, 0, 3.2);
    const lapBaseSil = makeEl('path', { class: 'sil', d: lapBaseP.sil }, laptopGroup);
    makeEl('path', { class: 'cr', d: lapBaseP.crease }, laptopGroup);
    // Subtle keyboard rows on base deck
    for (let r = 0; r < 3; r++) {
      const rx = -74 + r * 5.2;
      makeEl(
        'path',
        { class: 'cr lo', d: seg(P(rx, 11, 3.2), P(rx, 45, 3.2)) },
        laptopGroup
      );
    }
    // Trackpad crease
    makeEl(
      'path',
      {
        class: 'cr lo',
        d: poly(ringAt(P, rrect(-59, 22, -53, 34, 1, 2), 3.2)),
      },
      laptopGroup
    );
    const lapLidSil = makeEl('path', { class: 'sil' }, laptopGroup);
    const lapLidFace = makeEl('path', { class: 'cr' }, laptopGroup);
    const lapLine1 = makeEl('path', { class: 'cr lo' }, laptopGroup);
    const lapLine2 = makeEl('path', { class: 'cr lo' }, laptopGroup);
    const lapDot = makeEl('circle', { class: 'dot m', r: 1.5 }, laptopGroup);

    // Layer 3: Central Shared Clipboard Tray (center)
    const boardGroup = makeEl('g', {}, svg);
    const [boardOut, boardIn] = rings(-32, -26, 32, 26, 7, 1.8, 6);
    const boardP = prism(P, front, boardOut, boardIn, 0, 4.4);
    makeEl('path', { class: 'sil', d: boardP.sil }, boardGroup);
    makeEl('path', { class: 'cr', d: boardP.crease }, boardGroup);

    // Metallic clipboard clip bar mounted at far-left edge (-x)
    const [clipOut, clipIn] = rings(-34, -14, -24, 14, 3, 1.1, 4);
    const clipP = prism(P, front, clipOut, clipIn, 4.4, 8.6);
    makeEl('path', { class: 'sil', d: clipP.sil }, boardGroup);
    makeEl('path', { class: 'cr', d: clipP.crease }, boardGroup);
    const [archOut, archIn] = rings(-33, -7, -27, 7, 2.2, 0.8, 4);
    const archP = prism(P, front, archOut, archIn, 8.6, 11.2);
    makeEl('path', { class: 'sil', d: archP.sil }, boardGroup);
    makeEl('path', { class: 'cr lo', d: archP.crease }, boardGroup);

    // 4 Leaning Snippet Cards stacked back-to-front along x
    const CARD_COUNT = 4;
    const cardXs = [-16, -5.5, 5, 15.5];
    const cardEls = cardXs.map(() => {
      const g = makeEl('g', {}, boardGroup);
      const sil = makeEl('path', { class: 'sil' }, g);
      const face = makeEl('path', { class: 'cr lo' }, g);
      const l1 = makeEl('path', { class: 'cr lo' }, g);
      const l2 = makeEl('path', { class: 'cr lo' }, g);
      const l3 = makeEl('path', { class: 'cr lo' }, g);
      const dot = makeEl('circle', { class: 'dot m', r: 1.45 }, g);
      return { g, sil, face, l1, l2, l3, dot };
    });

    // Layer 4: Standing Campus Phone (front-right: x in [54, 82], y in [-34, -10])
    const phoneGroup = makeEl('g', {}, svg);
    const [dockOut, dockIn] = rings(54, -34, 82, -10, 5, 1.3, 5);
    const dockP = prism(P, front, dockOut, dockIn, 0, 2.5);
    makeEl('path', { class: 'sil', d: dockP.sil }, phoneGroup);
    makeEl('path', { class: 'cr lo', d: dockP.crease }, phoneGroup);

    const phoneSil = makeEl('path', { class: 'sil' }, phoneGroup);
    const phoneFace = makeEl('path', { class: 'cr' }, phoneGroup);
    const phoneNotch = makeEl('path', { class: 'cr lo' }, phoneGroup);
    const phoneLine1 = makeEl('path', { class: 'cr lo' }, phoneGroup);
    const phoneLine2 = makeEl('path', { class: 'cr lo' }, phoneGroup);
    const phoneDot = makeEl('circle', { class: 'dot m', r: 1.5 }, phoneGroup);

    // Hit-test centers measured in rest pose (Rule 01: never hit-test moving geometry)
    type ActiveTarget = 'rest' | 'laptop' | 'phone' | 'c0' | 'c1' | 'c2' | 'c3';
    const hitCenters: Array<{ id: ActiveTarget; pt: Pt2; radius: number }> = [
      { id: 'laptop', pt: P(-68, 28, 16), radius: 52 },
      { id: 'phone', pt: P(68, -22, 24), radius: 44 },
      { id: 'c0', pt: P(cardXs[0], 0, 18), radius: 22 },
      { id: 'c1', pt: P(cardXs[1], 0, 21), radius: 22 },
      { id: 'c2', pt: P(cardXs[2], 0, 18), radius: 22 },
      { id: 'c3', pt: P(cardXs[3], 0, 18), radius: 22 },
    ];

    const LABEL_MAP: Record<ActiveTarget, string> = {
      rest: 'rest',
      laptop: 'laptop · send',
      phone: 'phone · sync',
      c0: 'clip 01',
      c1: 'clip 02',
      c2: 'clip 03',
      c3: 'clip 04',
    };

    // Springs (continuous motion, Hairline Rule 08: k=100, c=18, m=1)
    const lidSpring: SpringState = spring(0);
    const phoneSpring: SpringState = spring(0);
    const cardSprings: SpringState[] = [
      spring(0.15),
      spring(0.55), // Rest focal card slightly lifted
      spring(0.22),
      spring(0.06),
    ];

    let active: ActiveTarget = 'rest';
    let lastLabel = '';
    let rafId: number | null = null;
    let lastTime = 0;
    let tourTimer: number | null = null;
    let userHovering = false;
    let inView = true;

    const report = (text: string) => {
      if (text !== lastLabel) {
        lastLabel = text;
        onReadRef.current?.(text);
      }
    };

    const draw = () => {
      // Which single visual element holds the Cobalt highlight? (Rule 04)
      const hiTarget: ActiveTarget = active === 'rest' ? 'c1' : active;

      // Update Laptop lid hinge angle (base hinge at x = -80, y = 28, z = 3.2)
      const lidDeg = lerp(104, 120, clamp(lidSpring.x, 0, 1));
      const tLid = rad(lidDeg);
      // Local screen v-axis goes UP along lid (tilts back toward -x for deg > 90)
      const lidV: Pt3 = [Math.cos(tLid), 0, Math.sin(tLid)];
      const lidN: Pt3 = [Math.sin(tLid), 0, -Math.cos(tLid)];
      const lidOrigin: Pt3 = [
        -80 + lidV[0] * 14,
        28,
        3.2 + lidV[2] * 14,
      ];
      const lidSlab = orientedSlab(
        P,
        lidOrigin,
        [0, 1, 0],
        lidV,
        lidN,
        46,
        28,
        3.6,
        2,
        2.4,
        4
      );
      lapLidSil.setAttribute('d', lidSlab.sil);
      lapLidFace.setAttribute('d', lidSlab.face);
      lapLine1.setAttribute('d', seg(lidSlab.mapPt(-14, 5), lidSlab.mapPt(10, 5)));
      lapLine2.setAttribute('d', seg(lidSlab.mapPt(-14, 0), lidSlab.mapPt(4, 0)));
      const ldp = lidSlab.mapPt(-14, 9);
      setAttrs(lapDot, { cx: r2(ldp[0]), cy: r2(ldp[1]) });

      const lapOn = hiTarget === 'laptop';
      lapLidSil.setAttribute('class', lapOn ? 'sil hi' : 'sil');
      lapBaseSil.setAttribute('class', lapOn ? 'sil hi' : 'sil');
      lapLidFace.setAttribute('class', lapOn ? 'cr hi' : 'cr');
      lapDot.setAttribute('class', lapOn ? 'dot' : 'dot m');
      linkLaptop.setAttribute('class', lapOn ? 'dash active' : 'dash');
      dotLap.setAttribute('class', lapOn ? 'dot' : 'dot m');

      // Update 4 Clipboard Snippet Cards
      const lean = rad(15);
      const cu: Pt3 = [0, 1, 0];
      const cv: Pt3 = [-Math.sin(lean), 0, Math.cos(lean)];
      const cn: Pt3 = [Math.cos(lean), 0, Math.sin(lean)];
      const lineLengths = [
        [10, 6, 13],
        [13, 8, 4],
        [8, 12, 6],
        [11, 5, 9],
      ];
      cardEls.forEach((el, i) => {
        const lift = clamp(cardSprings[i].x, 0, 1) * 12;
        const origin: Pt3 = [cardXs[i], 0, 15.5 + lift];
        const slab = orientedSlab(P, origin, cu, cv, cn, 38, 22, 3, 1.9, 1.9, 4);
        el.sil.setAttribute('d', slab.sil);
        el.face.setAttribute('d', slab.face);
        const [a, b, c] = lineLengths[i];
        el.l1.setAttribute('d', seg(slab.mapPt(-12, 4.5), slab.mapPt(-12 + a, 4.5)));
        el.l2.setAttribute('d', seg(slab.mapPt(-12, 0), slab.mapPt(-12 + b, 0)));
        el.l3.setAttribute('d', seg(slab.mapPt(-12, -4.5), slab.mapPt(-12 + c, -4.5)));
        const dp = slab.mapPt(11.5, 4.5);
        setAttrs(el.dot, { cx: r2(dp[0]), cy: r2(dp[1]) });

        const isOn = hiTarget === `c${i}`;
        el.sil.setAttribute('class', isOn ? 'sil hi' : 'sil');
        el.face.setAttribute('class', isOn ? 'cr hi' : 'cr lo');
        el.dot.setAttribute('class', isOn ? 'dot' : 'dot m');
      });

      // Update Standing Phone
      const phLift = clamp(phoneSpring.x, 0, 1) * 7.5;
      const phTilt = rad(11);
      const pu: Pt3 = [0, 1, 0];
      const pv: Pt3 = [-Math.sin(phTilt), 0, Math.cos(phTilt)];
      const pn: Pt3 = [Math.cos(phTilt), 0, Math.sin(phTilt)];
      const phOrigin: Pt3 = [67, -22, 23 + phLift];
      const phSlab = orientedSlab(P, phOrigin, pu, pv, pn, 22, 40, 3.6, 2.4, 1.9, 4);
      phoneSil.setAttribute('d', phSlab.sil);
      phoneFace.setAttribute('d', phSlab.face);
      phoneNotch.setAttribute('d', seg(phSlab.mapPt(-3.5, 14.5), phSlab.mapPt(3.5, 14.5)));
      phoneLine1.setAttribute('d', seg(phSlab.mapPt(-6.5, 4), phSlab.mapPt(5.5, 4)));
      phoneLine2.setAttribute('d', seg(phSlab.mapPt(-6.5, -1), phSlab.mapPt(2, -1)));
      const pdp = phSlab.mapPt(-5, 9.5);
      setAttrs(phoneDot, { cx: r2(pdp[0]), cy: r2(pdp[1]) });

      const phOn = hiTarget === 'phone';
      phoneSil.setAttribute('class', phOn ? 'sil hi' : 'sil');
      phoneFace.setAttribute('class', phOn ? 'cr hi' : 'cr');
      phoneDot.setAttribute('class', phOn ? 'dot' : 'dot m');
      linkPhone.setAttribute('class', phOn ? 'dash active' : 'dash');
      dotPho.setAttribute('class', phOn ? 'dot' : 'dot m');

      report(LABEL_MAP[active]);
    };

    const applyTargets = (next: ActiveTarget) => {
      active = next;
      lidSpring.t = next === 'laptop' ? 1 : 0;
      phoneSpring.t = next === 'phone' ? 1 : 0;
      const restHeights = [0.15, 0.55, 0.22, 0.06];
      cardSprings.forEach((sp, i) => {
        if (next === 'rest') {
          sp.t = restHeights[i];
        } else if (next.startsWith('c')) {
          const idx = Number(next[1]);
          const dist = Math.abs(idx - i);
          sp.t = dist === 0 ? 1 : dist === 1 ? 0.36 : 0.08;
        } else if (next === 'laptop') {
          sp.t = i === 0 ? 0.52 : 0.14;
        } else {
          sp.t = i === 3 ? 0.52 : 0.14;
        }
      });
      wake();
    };

    const tick = (now: number) => {
      rafId = null;
      if (!inView) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - (lastTime || now)) / 1000));
      lastTime = now;

      let moving = false;
      if (stepS(lidSpring, dt)) moving = true;
      if (stepS(phoneSpring, dt)) moving = true;
      for (const sp of cardSprings) {
        if (stepS(sp, dt)) moving = true;
      }

      draw();
      if (moving) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const wake = () => {
      if (rafId === null && inView) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    // Initial composed rest frame
    draw();

    // Pointer handling
    const pickTarget = (clientX: number, clientY: number): ActiveTarget => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return 'rest';
      const vx = ((clientX - rect.left) / rect.width) * 400;
      const vy = ((clientY - rect.top) / rect.height) * 320;
      let best: ActiveTarget = 'rest';
      let bestScore = Infinity;
      for (const item of hitCenters) {
        const d = Math.hypot(vx - item.pt[0], vy - item.pt[1]);
        if (d < item.radius && d / item.radius < bestScore) {
          bestScore = d / item.radius;
          best = item.id;
        }
      }
      return best;
    };

    const onPointerMove = (e: PointerEvent) => {
      userHovering = true;
      const next = pickTarget(e.clientX, e.clientY);
      if (next !== active) applyTargets(next);
    };

    const onPointerLeave = () => {
      userHovering = false;
      if (active !== 'rest') applyTargets('rest');
    };

    const cycleOrder: ActiveTarget[] = ['laptop', 'c0', 'c1', 'c2', 'c3', 'phone'];
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        userHovering = true;
        const idx = cycleOrder.indexOf(active);
        applyTargets(cycleOrder[(idx + 1) % cycleOrder.length]);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        userHovering = true;
        const idx = cycleOrder.indexOf(active);
        applyTargets(cycleOrder[(idx - 1 + cycleOrder.length) % cycleOrder.length]);
      } else if (e.key === 'Escape') {
        userHovering = false;
        applyTargets('rest');
      }
    };

    svg.addEventListener('pointermove', onPointerMove);
    svg.addEventListener('pointerleave', onPointerLeave);
    svg.addEventListener('keydown', onKeyDown);

    // Pause animation when scrolled offscreen (Rule 07)
    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inView = entries.some((en) => en.isIntersecting);
              if (inView) wake();
            },
            { threshold: 0.05 }
          )
        : null;
    observer?.observe(svg);

    // Optional gentle tour when `play` is true
    const tourStops: ActiveTarget[] = ['laptop', 'c2', 'phone', 'rest'];
    let stopIdx = 0;
    const scheduleTour = () => {
      if (!playRef.current || reducedMotion()) return;
      tourTimer = window.setInterval(() => {
        if (!inView || userHovering || !playRef.current) return;
        applyTargets(tourStops[stopIdx]);
        stopIdx = (stopIdx + 1) % tourStops.length;
      }, 2100);
    };
    scheduleTour();

    return () => {
      svg.removeEventListener('pointermove', onPointerMove);
      svg.removeEventListener('pointerleave', onPointerLeave);
      svg.removeEventListener('keydown', onKeyDown);
      observer?.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (tourTimer !== null) window.clearInterval(tourTimer);
      while (svg.firstChild) svg.removeChild(svg.firstChild);
    };
  }, [play]);

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 400 320"
      role="img"
      tabIndex={0}
      aria-label={label}
      className={`qc-hl-svg ${className}`}
    />
  );
}

/**
 * Custom Hairline-style isometric animation for QuickClip's auto-expiring rooms:
 * Five stacked snapshot layers beside a sweeping radial expiry dial.
 * Moving across the figure sweeps the timer and settles the layers flat as rooms expire.
 */
export function ExpiryTimerFigure({
  onRead,
  play = false,
  label = 'Interactive isometric diagram of an expiry countdown dial controlling five temporary clipboard layers',
  className = '',
}: QuickClipFigureProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const onReadRef = useRef(onRead);
  const playRef = useRef(play);
  onReadRef.current = onRead;
  playRef.current = play;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const C = Cam(45, 0.5, 1.88);
    const bounds: Pt3[] = [
      [-64, -40, 0],
      [-64, 42, 0],
      [64, -40, 0],
      [64, 42, 0],
      [26, -6, 62],
    ];
    fit(C, bounds, 200, 174);
    const P = proj(C);
    const front = facing(C);

    // Subtle recessed base plinth
    const baseGroup = makeEl('g', {}, svg);
    const [baseOut, baseIn] = rings(-64, -40, 62, 42, 8, 2, 6);
    const baseP = prism(P, front, baseOut, baseIn, 0, 5.2);
    makeEl('path', { class: 'sil', d: baseP.sil }, baseGroup);
    makeEl('path', { class: 'cr', d: baseP.crease }, baseGroup);

    // Dial housing on the near-left side (-x, +y -> left of frame)
    const dialCx = -26;
    const dialCy = 8;
    const dialR = 25;
    const dialGroup = makeEl('g', {}, svg);
    const dialOuter = circ(dialR, 40).map((s) => ({
      ...s,
      u: s.u + dialCx,
      v: s.v + dialCy,
    }));
    const dialInner = circ(dialR - 2.2, 40).map((s) => ({
      ...s,
      u: s.u + dialCx,
      v: s.v + dialCy,
    }));
    const dialP = prism(P, front, dialOuter, dialInner, 5.2, 10.6);
    makeEl('path', { class: 'sil', d: dialP.sil }, dialGroup);
    makeEl('path', { class: 'cr', d: dialP.crease }, dialGroup);

    // 12 radial tick hairlines on the dial face
    const tickEls: SVGPathElement[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 15.5 : 18;
      const r1 = 21;
      const el = makeEl(
        'path',
        {
          class: i % 3 === 0 ? 'cr' : 'cr lo',
          d: seg(
            P(dialCx + Math.cos(a) * r0, dialCy + Math.sin(a) * r0, 10.7),
            P(dialCx + Math.cos(a) * r1, dialCy + Math.sin(a) * r1, 10.7)
          ),
        },
        dialGroup
      );
      tickEls.push(el);
    }

    const handEl = makeEl('path', { class: 'sil hi' }, dialGroup);
    const pinOut = circ(3, 18).map((s) => ({ ...s, u: s.u + dialCx, v: s.v + dialCy }));
    const pinIn = circ(1.8, 18).map((s) => ({ ...s, u: s.u + dialCx, v: s.v + dialCy }));
    const pinP = prism(P, front, pinOut, pinIn, 10.6, 13.4);
    makeEl('path', { class: 'sil', d: pinP.sil }, dialGroup);
    makeEl('path', { class: 'cr lo', d: pinP.crease }, dialGroup);

    // Dashed guide connector on base between dial and stacked layers
    makeEl(
      'path',
      {
        class: 'dash',
        d: seg(P(-2, 0, 5.4), P(14, -8, 5.4)),
      },
      baseGroup
    );

    // 5 stacked rounded clipboard snapshot layers on the right
    const SLAB_COUNT = 5;
    const [slabOut, slabIn] = rings(10, -28, 52, 14, 5.5, 1.5, 5);
    const slabEls = Array.from({ length: SLAB_COUNT }, () => {
      const g = makeEl('g', {}, svg);
      const sil = makeEl('path', { class: 'sil' }, g);
      const cr = makeEl('path', { class: 'cr lo' }, g);
      const bar = makeEl('path', { class: 'cr lo' }, g);
      const dot = makeEl('circle', { class: 'dot m', r: 1.45 }, g);
      return { g, sil, cr, bar, dot };
    });

    const pctSpring = spring(0.58); // Rest near ~58% (~2 days)
    let inView = true;
    let rafId: number | null = null;
    let lastTime = 0;
    let lastLabel = '';
    let userHovering = false;
    let tourTimer: number | null = null;

    const getLabel = (v: number): string => {
      if (v <= 0.1) return 'expired';
      if (v <= 0.3) return '1 hr';
      if (v <= 0.55) return '12 hr';
      if (v <= 0.8) return '2 days';
      return '7 days';
    };

    const report = (text: string) => {
      if (text !== lastLabel) {
        lastLabel = text;
        onReadRef.current?.(text);
      }
    };

    const draw = () => {
      const level = clamp(pctSpring.x, 0, 1);

      // Rotate dial hand clockwise around vertical axis (0 = empty, 1 = 7 days full)
      const angle = rad(lerp(-140, 140, level));
      const hx = dialCx + Math.cos(angle) * 16.5;
      const hy = dialCy + Math.sin(angle) * 16.5;
      handEl.setAttribute('d', seg(P(dialCx, dialCy, 12.6), P(hx, hy, 12.6)));
      handEl.setAttribute('class', level > 0.08 ? 'sil hi' : 'sil');

      // Highlight tick closest to current hand angle
      tickEls.forEach((el, idx) => {
        const tickAngle = (idx / 12) * Math.PI * 2;
        const diff = Math.abs(Math.atan2(Math.sin(tickAngle - angle), Math.cos(tickAngle - angle)));
        const on = level > 0.06 && diff < Math.PI / 14;
        el.setAttribute('class', on ? 'cr hi' : idx % 3 === 0 ? 'cr' : 'cr lo');
      });

      // Compute which single layer is the highest active layer (Rule 04)
      const activeIdx = Math.round(level * (SLAB_COUNT - 1));
      slabEls.forEach((el, i) => {
        const share = clamp(level * SLAB_COUNT - i, 0, 1);
        const zBase = 5.4 + i * (1.2 + share * 8.2);
        const zTop = zBase + 3.2;
        const sp = prism(P, front, slabOut, slabIn, zBase, zTop);
        el.sil.setAttribute('d', sp.sil);
        el.cr.setAttribute('d', sp.crease);
        const barLen = 14 + ((i * 7) % 14);
        el.bar.setAttribute(
          'd',
          seg(P(18, -14, zTop), P(18 + barLen, -14, zTop))
        );
        const dp = P(43, 6, zTop);
        setAttrs(el.dot, { cx: r2(dp[0]), cy: r2(dp[1]) });

        const isTopActive = level > 0.05 && i === activeIdx;
        el.sil.setAttribute('class', isTopActive ? 'sil hi' : 'sil');
        el.cr.setAttribute('class', isTopActive ? 'cr hi' : 'cr lo');
        el.dot.setAttribute('class', isTopActive ? 'dot' : share > 0.2 ? 'dot m' : 'dot off');
      });

      report(userHovering ? getLabel(level) : 'rest');
    };

    const tick = (now: number) => {
      rafId = null;
      if (!inView) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - (lastTime || now)) / 1000));
      lastTime = now;
      const moving = stepS(pctSpring, dt);
      draw();
      if (moving) rafId = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (rafId === null && inView) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    draw();

    const onPointerMove = (e: PointerEvent) => {
      userHovering = true;
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const nx = clamp((e.clientX - rect.left) / rect.width, 0.05, 0.95);
      pctSpring.t = clamp((nx - 0.1) / 0.8, 0, 1);
      wake();
    };

    const onPointerLeave = () => {
      userHovering = false;
      pctSpring.t = 0.58;
      wake();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        userHovering = true;
        pctSpring.t = clamp(pctSpring.t + 0.22, 0, 1);
        wake();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        userHovering = true;
        pctSpring.t = clamp(pctSpring.t - 0.22, 0, 1);
        wake();
      }
    };

    svg.addEventListener('pointermove', onPointerMove);
    svg.addEventListener('pointerleave', onPointerLeave);
    svg.addEventListener('keydown', onKeyDown);

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inView = entries.some((en) => en.isIntersecting);
              if (inView) wake();
            },
            { threshold: 0.05 }
          )
        : null;
    observer?.observe(svg);

    const tourValues = [0.95, 0.35, 0.04, 0.58];
    let stopIdx = 0;
    if (playRef.current && !reducedMotion()) {
      tourTimer = window.setInterval(() => {
        if (!inView || userHovering || !playRef.current) return;
        pctSpring.t = tourValues[stopIdx];
        stopIdx = (stopIdx + 1) % tourValues.length;
        wake();
      }, 2200);
    }

    return () => {
      svg.removeEventListener('pointermove', onPointerMove);
      svg.removeEventListener('pointerleave', onPointerLeave);
      svg.removeEventListener('keydown', onKeyDown);
      observer?.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (tourTimer !== null) window.clearInterval(tourTimer);
      while (svg.firstChild) svg.removeChild(svg.firstChild);
    };
  }, [play]);

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 400 320"
      role="img"
      tabIndex={0}
      aria-label={label}
      className={`qc-hl-svg ${className}`}
    />
  );
}
