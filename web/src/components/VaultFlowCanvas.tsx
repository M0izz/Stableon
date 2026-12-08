"use client";

import { useEffect, useRef } from "react";

interface VaultFlowCanvasProps {
  activeStage: number; // 0..3
  fundedRatio?: number;
  circuitBroken?: boolean;
}

const NODE_LABELS = ["01 CoP Gate", "02 Escrow Vault", "03 PQ + Firewall", "04 Streams"];

export function VaultFlowCanvas({
  activeStage,
  fundedRatio = 0.68,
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
      const h = canvas.clientHeight || 116;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const padX = 46;
      const span = Math.max(120, w - padX * 2);
      const stepX = span / (NODE_LABELS.length - 1);
      const cy = h * 0.44;

      // Connector rails
      for (let i = 0; i < NODE_LABELS.length - 1; i++) {
        const x1 = padX + i * stepX;
        const x2 = padX + (i + 1) * stepX;
        const lit = !circuitBroken && i < activeStage + 1;

        ctx.strokeStyle = circuitBroken
          ? "rgba(248, 113, 113, 0.4)"
          : lit
            ? "rgba(96, 242, 255, 0.55)"
            : "rgba(255, 255, 255, 0.12)";
        ctx.lineWidth = lit ? 2 : 1.25;
        ctx.setLineDash(lit ? [] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(x1 + 14, cy);
        ctx.lineTo(x2 - 14, cy);
        ctx.stroke();
        ctx.setLineDash([]);

        // Animated token packet along lit path
        if (!prefersReduced && lit) {
          const p = ((tick * 0.015 + i * 0.33) % 1);
          const px = x1 + 14 + (x2 - x1 - 28) * p;
          ctx.fillStyle = circuitBroken ? "#f87171" : "#60f2ff";
          ctx.shadowColor = circuitBroken ? "#f87171" : "#60f2ff";
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(px, cy, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }

      // Nodes
      for (let i = 0; i < NODE_LABELS.length; i++) {
        const nx = padX + i * stepX;
        const isCurrent = i === activeStage;
        const isDone = !circuitBroken && i < activeStage;

        ctx.fillStyle = circuitBroken && isCurrent
          ? "rgba(239, 68, 68, 0.25)"
          : isCurrent
            ? "rgba(96, 242, 255, 0.2)"
            : isDone
              ? "rgba(52, 211, 153, 0.16)"
              : "rgba(255, 255, 255, 0.04)";
        ctx.strokeStyle = circuitBroken && isCurrent
          ? "#f87171"
          : isCurrent
            ? "#60f2ff"
            : isDone
              ? "#34d399"
              : "rgba(255, 255, 255, 0.22)";
        ctx.lineWidth = isCurrent ? 2 : 1.25;

        ctx.beginPath();
        ctx.arc(nx, cy, isCurrent ? 14 : 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Inner fill bar gauge on Escrow Vault node (index 1)
        if (i === 1 && !circuitBroken) {
          ctx.fillStyle = "rgba(52, 211, 153, 0.7)";
          const r = 6;
          ctx.beginPath();
          ctx.arc(nx, cy, Math.max(2, r * Math.min(1, fundedRatio)), 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = isCurrent ? "#f5f7fa" : isDone ? "#34d399" : "#8b93a7";
          ctx.font = "600 10px ui-monospace, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(`0${i + 1}`, nx, cy + 0.5);
        }

        ctx.fillStyle = isCurrent ? "#f5f7fa" : "#8b93a7";
        ctx.font = "500 11px Inter, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(NODE_LABELS[i], nx, cy + 20);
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
        borderRadius: 12,
        border: "1px solid var(--line)",
        background: "rgba(5, 7, 12, 0.72)",
        padding: "8px 6px 4px",
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: 96, display: "block" }}
        aria-label="Interactive Stableon ProofCrowd vault escrow flow visualization"
      />
    </div>
  );
}
