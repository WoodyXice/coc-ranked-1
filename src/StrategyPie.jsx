import { useEffect, useRef } from "react";
import { themeColor, useTheme } from "./theme.mjs";

const TAU = Math.PI * 2;

// rows: [{ share, color }], drawn clockwise from 12 o'clock.
export default function StrategyPie({ rows, active, onActive, size = 400, label = "流派占比饼图，详细比例见旁边的表格" }) {
  const canvas = useRef(null);
  const angle = useRef([]);
  const { resolved: theme } = useTheme();

  useEffect(() => {
    const element = canvas.current;
    const density = Math.max(1, window.devicePixelRatio || 1);
    element.width = size * density;
    element.height = size * density;
    const context = element.getContext("2d");
    context.scale(density, density);
    const scale = size / 400;
    const center = size / 2;
    const radius = center - 1.5;
    const labels = [];
    let start = -Math.PI / 2;
    const separator = themeColor("--surface", "#fff");

    angle.current = rows.map((row, index) => {
      const end = start + row.share * TAU;
      if (row.share <= 0) return end;
      context.beginPath();
      context.moveTo(center, center);
      context.arc(center, center, radius, start, end);
      context.closePath();
      context.globalAlpha = active === null || active === index ? 1 : 0.55;
      context.fillStyle = row.color;
      context.fill();
      context.globalAlpha = 1;
      context.lineWidth = Math.max(1.5, 3 * scale);
      context.strokeStyle = separator;
      if (row.share < 1) context.stroke();
      const middle = (start + end) / 2;
      if (row.share >= 0.05) labels.push({ middle, share: row.share });
      start = end;
      return end;
    });

    context.fillStyle = "#fff";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = `700 ${Math.max(11, Math.round(18 * scale))}px Arial, sans-serif`;
    for (const { middle, share } of labels) {
      const text = Math.round(share * 100) + "%";
      const x = center + Math.cos(middle) * 132 * scale;
      const y = center + Math.sin(middle) * 132 * scale;
      context.lineWidth = 3;
      context.strokeStyle = "#253347";
      context.strokeText(text, x, y);
      context.fillText(text, x, y);
    }
  }, [rows, active, theme, size]);

  function move(event) {
    const rect = canvas.current.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    if (Math.hypot(x, y) > 0.5 || !rows.length) {
      onActive(null);
      return;
    }
    const fromTop = (Math.atan2(y, x) + Math.PI / 2 + TAU) % TAU - Math.PI / 2;
    const index = angle.current.findIndex((end) => fromTop < end);
    onActive(index < 0 ? null : index);
  }

  return (
    <canvas
      className="pie"
      ref={canvas}
      role="img"
      aria-label={label}
      onPointerMove={move}
      onPointerLeave={() => onActive(null)}
    />
  );
}
