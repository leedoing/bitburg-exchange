export function Sparkline({ points, color = 'var(--accent)', width = 120, height = 28 }: { points: [number, number][]; color?: string; width?: number; height?: number }) {
    if (points.length < 2) return <span className="muted">-</span>;
    const max = Math.max(1, ...points.map((p) => p[1]));
    const t0 = points[0][0];
    const span = Math.max(1, points[points.length - 1][0] - t0);
    const d = points.map(([t, v]) => `${((t - t0) / span) * width},${height - 2 - (v / max) * (height - 4)}`).join(' ');
    return (
        <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden>
            <polyline points={d} fill="none" style={{ stroke: color }} strokeWidth={1.5} />
        </svg>
    );
}
