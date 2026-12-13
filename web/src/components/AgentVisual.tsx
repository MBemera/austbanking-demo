import { memo, useId } from "react";

// Project a twisted ribbon with a varying radius into a set of closed contours.
const contours = Array.from({ length: 84 }, (_, i) => {
  const t = i / 83;
  return (
    Array.from({ length: 157 }, (_, j) => {
      const a = (2 * Math.PI * j) / 156;
      const r = 53 + 18 * Math.cos(3 * a + t * 3.8) + 10 * Math.sin(a * 2 - 1.7 * t);
      const x = 116 + 1.15 * r * Math.cos(a) + 32 * (t - 0.5);
      const y = 86 + 0.92 * r * Math.sin(a) - 17 * (t - 0.5) + 0.14 * (x - 116);
      return (j ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
    }).join("") + "Z"
  );
});
export const AgentVisual = memo(function AgentVisual() {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 232 178" className="agentArt" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0.25" x2="1" y2=".62">
          <stop stopColor="#4565ff" />
          <stop offset=".39" stopColor="#6432ec" />
          <stop offset=".69" stopColor="#bb51df" />
          <stop offset="1" stopColor="#fc7f5f" />
        </linearGradient>
        <radialGradient id={id + "glow"}>
          <stop stopColor="#f3e4ff" />
          <stop offset=".67" stopColor="#efe9ff" stopOpacity=".72" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="116" cy="89" rx="114" ry="89" fill={"url(#" + id + "glow)"} />
      <g fill="none" stroke={"url(#" + id + ")"} strokeWidth=".88">
        {contours.map((d, i) => (
          <path key={i} d={d} opacity={0.55 + 0.35 * Math.cos(i * 0.15)} />
        ))}
      </g>
    </svg>
  );
});
