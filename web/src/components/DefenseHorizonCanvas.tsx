"use client";

import { useEffect, useRef } from "react";

const RING_GLYPHS = "0xAEVUM·KECCAK256·ERC8004·COP·INJ001·PQ·MERKLE·EIP3009·";

/**
 * Sweeping burnt-copper defense horizon with rotating monospace telemetry ring
 * for the Red-Team Defense Arena hero.
 */
export function DefenseHorizonCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let raf = 0;
    let t = 0;

    function render() {
      if (!canvas || !ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 1200;
      const h = canvas.clientHeight || 280;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Rich burnt-copper & obsidian horizon gradient
      const bg = ctx.createRadialGradient(w * 0.72, h * 0.3, 20, w * 0.55, h * 0.45, w * 0.85);
      bg.addColorStop(0, "rgba(232, 114, 58, 0.42)");
      bg.addColorStop(0.45, "rgba(138, 52, 24, 0.28)");
      bg.addColorStop(0.85, "rgba(12, 11, 14, 0.94)");
      bg.addColorStop(1, "#07080b");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Layered terrain silhouettes
      ctx.fillStyle = "rgba(10, 8, 10, 0.55)";
      ctx.beginPath();
      ctx.moveTo(0, h);
      ctx.lineTo(0, h * 0.76);
      ctx.quadraticCurveTo(w * 0.25, h * 0.56, w * 0.48, h * 0.74);
      ctx.quadraticCurveTo(w * 0.74, h * 0.88, w, h * 0.58);
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      // Sweeping rotating telemetry glyph arc
      const cx = w * 0.82;
      const cy = h * 0.52;
      const radius = Math.min(w, h) * 0.95;
      const rot = t * 0.0022;

      ctx.strokeStyle = "rgba(255, 198, 160, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, Math.PI * 0.7, Math.PI * 1.45);
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 224, 202, 0.45)";
      ctx.font = "500 10.5px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const chars = RING_GLYPHS.split("");
      for (let i = 0; i < chars.length; i++) {
        const ang = rot + (i / chars.length) * Math.PI * 1.1 + Math.PI * 0.65;
        const gx = cx + Math.cos(ang) * (radius - 14);
        const gy = cy + Math.sin(ang) * (radius - 14);
        if (gx < -20 || gx > w + 20 || gy < -20 || gy > h + 20) continue;
        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(ang + Math.PI / 2);
        ctx.fillText(chars[i], 0, 0);
        ctx.restore();
      }

      // Clean edge dissolve into page ground
      const fadeBottom = ctx.createLinearGradient(0, h * 0.65, 0, h);
      fadeBottom.addColorStop(0, "rgba(7, 8, 11, 0)");
      fadeBottom.addColorStop(1, "#050609");
      ctx.fillStyle = fadeBottom;
      ctx.fillRect(0, h * 0.65, w, h * 0.35);

      ctx.restore();
      t++;
      if (!prefersReduced) {
        raf = window.requestAnimationFrame(render);
      }
    }

    render();
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
      }}
      aria-hidden="true"
    />
  );
}
