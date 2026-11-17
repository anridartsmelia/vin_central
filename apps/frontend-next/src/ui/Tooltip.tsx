/**
 * The readout that follows the pointer.
 *
 * Drawn inside the SVG rather than as an HTML overlay so it scales with the
 * chart and cannot drift out of alignment with the mark it describes. It flips
 * to the left of the cursor near the right edge, which is the only thing that
 * makes a tooltip usable on the last month of a series — the month a reader is
 * most likely to point at.
 */
export interface Row { label: string; value: string; color?: string }

export default function Tooltip({ x, y, w, title, rows, width = 190 }: {
  x: number; y: number; w: number;
  title: string; rows: Row[]; width?: number;
}) {
  const h = 22 + rows.length * 16;
  const flip = x + width + 14 > w;
  const bx = flip ? x - width - 10 : x + 10;
  const by = Math.max(4, y - h / 2);

  return (
    <g pointerEvents="none">
      <rect x={bx} y={by} width={width} height={h} rx="6"
            fill="var(--panel)" stroke="var(--line-strong)" opacity="0.98" />
      <text x={bx + 9} y={by + 15} fontSize="12" fontWeight="650" fill="var(--ink)">
        {title}
      </text>
      {rows.map((r, i) => (
        <g key={r.label}>
          {r.color && (
            <rect x={bx + 9} y={by + 24 + i * 16} width="8" height="3" rx="1.5"
                  fill={r.color} />
          )}
          <text x={bx + (r.color ? 22 : 9)} y={by + 30 + i * 16} fontSize="12"
                fill="var(--ink2)">{r.label}</text>
          <text x={bx + width - 9} y={by + 30 + i * 16} fontSize="12"
                textAnchor="end" fontFamily="var(--mono)" fill="var(--ink)">
            {r.value}
          </text>
        </g>
      ))}
    </g>
  );
}
