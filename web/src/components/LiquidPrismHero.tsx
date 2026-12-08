"use client";

import { useEffect, useRef } from "react";

/**
 * Architectural fluted-glass liquid spectrum & orbital Keccak telemetry stage.
 * Inspired by optical refractive vertical ribs over flowing cobalt, pearl, and copper waves.
 */
export function LiquidPrismHero() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerX = useRef(0.5);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let raf = 0;
    let t = 0;
    let smoothPointer = 0.5;

    function onMove(e: PointerEvent) {
      const rect = canvas?.getBoundingClientRect();
      if (!rect || rect.width === 0) return;
      pointerX.current = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    }

    window.addEventListener("pointermove", onMove, { passive: true });

    function render() {
      if (!canvas || !ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 1200;
      const h = canvas.clientHeight || 320;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      smoothPointer += (pointerX.current - smoothPointer) * 0.06;
      const phase = t * 0.016 + (smoothPointer - 0.5) * 1.4;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Deep midnight base
      ctx.fillStyle = "#040509";
      ctx.fillRect(0, 0, w, h);

      // Sculptural flowing liquid silk ribbons across vertical fluted columns
      const numFlutes = w < 640 ? 9 : 14;
      const fluteW = w / numFlutes;

      for (let i = 0; i < numFlutes; i++) {
        const x = i * fluteW;
        const norm = i / Math.max(1, numFlutes - 1);

        // Undulating wave offsets per flute creating refractive liquid glass folds
        const fold = Math.sin(norm * 4.2 + phase) * 0.5 + Math.cos(norm * 2.5 - phase * 0.7) * 0.5;
        const shimmer = 0.5 + 0.5 * Math.sin(norm * 6.5 - phase * 1.2);

        const grad = ctx.createLinearGradient(x, 0, x + fluteW, h);

        // Blend cobalt sapphire (#1b4dff), pearl silver (#e6ecf8), and warm copper-peach (#e09270)
        if (norm < 0.42) {
          grad.addColorStop(0, "#050712");
          grad.addColorStop(0.28 + fold * 0.08, `rgba(24, 68, 214, ${0.42 + shimmer * 0.35})`);
          grad.addColorStop(0.56 + fold * 0.06, `rgba(110, 165, 255, ${0.5 + shimmer * 0.3})`);
          grad.addColorStop(0.84, "rgba(18, 32, 76, 0.75)");
          grad.addColorStop(1, "#04050a");
        } else if (norm < 0.74) {
          grad.addColorStop(0, "#06070d");
          grad.addColorStop(0.22 + fold * 0.07, `rgba(195, 206, 224, ${0.35 + shimmer * 0.38})`);
          grad.addColorStop(0.54 - fold * 0.06, `rgba(229, 152, 118, ${0.56 + shimmer * 0.34})`);
          grad.addColorStop(0.82, `rgba(128, 76, 62, ${0.42 + fold * 0.15})`);
          grad.addColorStop(1, "#040509");
        } else {
          grad.addColorStop(0, "#050508");
          grad.addColorStop(0.3 + fold * 0.08, `rgba(218, 178, 156, ${0.28 + shimmer * 0.35})`);
          grad.addColorStop(0.62, `rgba(92, 108, 158, ${0.28 + shimmer * 0.25})`);
          grad.addColorStop(1, "#030407");
        }

        ctx.fillStyle = grad;
        ctx.fillRect(x, 0, fluteW + 0.5, h);

        // Crisp optical cylindrical glass specular edge + internal refraction highlight
        const specX = x + fluteW * (0.2 + 0.15 * Math.sin(phase + i * 0.7));
        const specGrad = ctx.createLinearGradient(x, 0, x + fluteW, 0);
        specGrad.addColorStop(0, "rgba(255, 255, 255, 0.12)");
        specGrad.addColorStop(0.14, "rgba(255, 255, 255, 0.02)");
        specGrad.addColorStop(Math.max(0.2, Math.min(0.8, (specX - x) / fluteW)), `rgba(255, 255, 255, ${0.06 + shimmer * 0.1})`);
        specGrad.addColorStop(0.92, "rgba(0, 0, 0, 0.42)");
        specGrad.addColorStop(1, "rgba(0, 0, 0, 0.75)");
        ctx.fillStyle = specGrad;
        ctx.fillRect(x, 0, fluteW, h);
      }

      // Top fade seam so typography & CTA above blend seamlessly into the sculpture
      const topFade = ctx.createLinearGradient(0, 0, 0, h * 0.38);
      topFade.addColorStop(0, "#050609");
      topFade.addColorStop(1, "rgba(5, 6, 9, 0)");
      ctx.fillStyle = topFade;
      ctx.fillRect(0, 0, w, h * 0.38);

      // Bottom subtle horizon vignette
      const botFade = ctx.createLinearGradient(0, h * 0.72, 0, h);
      botFade.addColorStop(0, "rgba(5, 6, 9, 0)");
      botFade.addColorStop(1, "#050609");
      ctx.fillStyle = botFade;
      ctx.fillRect(0, h * 0.72, w, h * 0.28);

      ctx.restore();
      t++;
      if (!prefersReduced) {
        raf = window.requestAnimationFrame(render);
      }
    }

    render();
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className="prism-stage" aria-hidden="true">
      <canvas ref={canvasRef} className="prism-canvas" />
    </div>
  );
}
