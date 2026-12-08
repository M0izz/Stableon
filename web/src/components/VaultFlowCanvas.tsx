"use client";

import { useEffect, useRef } from "react";

interface VaultFlowCanvasProps {
  activeStage: number; // 0..3
  fundedRatio?: number;
  circuitBroken?: boolean;
}

const NODE_LABELS = ["Identity", "Escrow", "PQ + Gate", "Streams"];

export function VaultFlowCanvas({
  activeStage,
  fundedRatio = 0.72,
  circuitBroken = false,
}: VaultFlowCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let tick = 0;

    function draw() {
      if (!canvas || !ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 440;
      const h = canvas.clientHeight || 92;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const padX = 44;
      const span = Math.max(120, w - padX * 2);
      const stepX = span / (NODE_LABELS.length - 1);
      const cy = h * 0.42;

      for (let i = 0; i < NODE_LABELS.length - 1; i++) {
        const x1 = padX + i * stepX;
        const x2 = padX + (i + 1) * stepX;
        const lit = !circuitBroken && i < activeStage + 1;

        ctx.strokeStyle = circuitBroken
          ? "rgba(248, 113, 113, 0.35)"
          : lit
            ? "rgba(126, 166, 255, 0.55)"
            : "rgba(255, 255, 255, 0.14)";
        ctx.lineWidth = lit ? 1.75 : 1;
        ctx.setLineDash(lit ? [] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(x1 + 13, cy);
        ctx.lineTo(x2 - 13, cy);
        ctx.stroke();
        ctx.setLineDash([]);

        if (!prefersReduced && lit) {
          const p = (tick * 0.014 + i * 0.33) % 1;
          const px = x1 + 13 + (x2 - x1 - 26) * p;
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(px, cy, 2.75, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      for (let i = 0; i < NODE_LABELS.length; i++) {
        const nx = padX + i * stepX;
        const isCurrent = i === activeStage;
        const isDone = !circuitBroken && i < activeStage;

        ctx.fillStyle = circuitBroken && isCurrent
          ? "rgba(239, 68, 68, 0.18)"
          : isCurrent
            ? "rgba(255, 255, 255, 0.16)"
            : isDone
              ? "rgba(52, 211, 153, 0.14)"
              : "rgba(255, 255, 255, 0.03)";
        ctx.strokeStyle = circuitBroken && isCurrent
          ? "#f87171"
          : isCurrent
            ? "#ffffff"
            : isDone
              ? "#34d399"
              : "rgba(255, 255, 255, 0.22)";
        ctx.lineWidth = isCurrent ? 1.75 : 1;

        ctx.beginPath();
        ctx.arc(nx, cy, isCurrent ? 13 : 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (i === 1 && !circuitBroken) {
          ctx.fillStyle = "rgba(52, 211, 153, 0.72)";
          ctx.beginPath();
          ctx.arc(nx, cy, Math.max(2, 5.5 * Math.min(1, fundedRatio)), 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = isCurrent ? "#f3f1eb" : isDone ? "#34d399" : "#949188";
          ctx.font = "600 10px ui-monospace, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(i + 1), nx, cy + 0.5);
        }

        ctx.fillStyle = isCurrent ? "#f3f1eb" : "#949188";
        ctx.font = "500 12px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(NODE_LABELS[i], nx, cy + 19);
      }

      ctx.restore();
      tick++;
      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(draw);
      }
    }

    draw();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [activeStage, fundedRatio, circuitBroken]);

  return (
    <div
      style={{
        borderRadius: 8,
        background: "var(--bg-elevated)",
        border: "1px solid var(--rule)",
        padding: "8px 6px 4px",
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: 84, display: "block" }}
        aria-label="Settlement vault flow"
      />
    </div>
  );
}
