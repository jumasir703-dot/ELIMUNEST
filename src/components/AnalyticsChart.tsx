import { useId, useMemo, useState, type ReactNode } from 'react';
import { BarChart3, PieChart, TrendingUp } from 'lucide-react';

export type ChartMode = 'bar' | 'pie' | 'line';

/**
 * Curated theme-independent multi-hue palette so analytics graphs always remain
 * vibrant and visually distinct regardless of the tenant's active theme palette.
 */
export const VIBRANT_CHART_PALETTE = [
  '#2563EB', // Cobalt Blue
  '#10B981', // Emerald Green
  '#F59E0B', // Amber Gold
  '#EC4899', // Rose Pink
  '#8B5CF6', // Violet Purple
  '#06B6D4', // Cyan Teal
  '#F97316', // Coral Orange
  '#14B8A6', // Jade Teal
  '#E11D48', // Crimson Rose
  '#6366F1', // Indigo
  '#84CC16', // Lime Green
  '#D946EF', // Fuchsia Magenta
] as const;

export interface AnalyticsChartDatum {
  id?: string;
  label: string;
  shortLabel?: string;
  value: number;
  secondaryLabel?: string;
  color?: string;
}

interface ChartTypeSwitcherProps {
  mode: ChartMode;
  onChange: (mode: ChartMode) => void;
  size?: 'sm' | 'md';
  label?: string;
}

export function ChartTypeSwitcher({
  mode,
  onChange,
  size = 'sm',
  label,
}: ChartTypeSwitcherProps) {
  const options: Array<{ id: ChartMode; label: string; icon: typeof BarChart3 }> = [
    { id: 'bar', label: 'Bar', icon: BarChart3 },
    { id: 'pie', label: 'Pie', icon: PieChart },
    { id: 'line', label: 'Line', icon: TrendingUp },
  ];

  return (
    <div className="inline-flex items-center gap-2">
      {label && (
        <span className="hidden text-[11px] font-medium text-slate-500 sm:inline dark:text-slate-400">
          {label}
        </span>
      )}
      <div
        role="group"
        aria-label={label || 'Chart type selector'}
        className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/90 p-0.5 dark:border-slate-700 dark:bg-slate-800/90"
      >
        {options.map((opt) => {
          const Icon = opt.icon;
          const active = mode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange(opt.id)}
              aria-pressed={active}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md font-semibold transition-all ${
                size === 'md' ? 'px-3 py-1.5 text-xs' : 'px-2.5 py-1 text-[11px]'
              } ${
                active
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Icon
                className="h-3.5 w-3.5 shrink-0"
                style={{
                  color: active
                    ? opt.id === 'bar'
                      ? '#2563EB'
                      : opt.id === 'pie'
                      ? '#EC4899'
                      : '#10B981'
                    : undefined,
                }}
              />
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface AnalyticsChartProps {
  title?: string;
  subtitle?: string;
  data: AnalyticsChartDatum[];
  mode: ChartMode;
  onModeChange?: (mode: ChartMode) => void;
  headerRight?: ReactNode;
  valueFormatter?: (value: number) => string;
  unitSuffix?: string;
  maxValue?: number;
  height?: number;
  emptyMessage?: string;
  showLegend?: boolean;
}

function defaultFormatValue(value: number, unitSuffix = ''): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = Math.abs(safe) >= 100 ? Math.round(safe).toLocaleString() : Number(safe.toFixed(1));
  return `${rounded}${unitSuffix}`;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describePieSlice(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number
): string {
  const startOuter = polarToCartesian(cx, cy, outerR, endAngle);
  const endOuter = polarToCartesian(cx, cy, outerR, startAngle);
  const startInner = polarToCartesian(cx, cy, innerR, endAngle);
  const endInner = polarToCartesian(cx, cy, innerR, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';

  return [
    `M ${startOuter.x.toFixed(2)} ${startOuter.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArcFlag} 0 ${endOuter.x.toFixed(2)} ${endOuter.y.toFixed(2)}`,
    `L ${endInner.x.toFixed(2)} ${endInner.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArcFlag} 1 ${startInner.x.toFixed(2)} ${startInner.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

export function AnalyticsChart({
  title,
  subtitle,
  data,
  mode,
  onModeChange,
  headerRight,
  valueFormatter,
  unitSuffix = '',
  maxValue,
  height = 230,
  emptyMessage = 'No analytics records available yet.',
  showLegend = true,
}: AnalyticsChartProps) {
  const uid = useId().replace(/:/g, '');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const coloredData = useMemo(
    () =>
      data.map((d, idx) => ({
        ...d,
        value: Number.isFinite(d.value) ? Math.max(0, d.value) : 0,
        shortLabel:
          d.shortLabel || (d.label.length > 12 ? `${d.label.slice(0, 11)}…` : d.label),
        color: d.color || VIBRANT_CHART_PALETTE[idx % VIBRANT_CHART_PALETTE.length],
      })),
    [data]
  );

  const fmt = (val: number) =>
    valueFormatter ? valueFormatter(val) : defaultFormatValue(val, unitSuffix);

  const computedMax = useMemo(() => {
    if (typeof maxValue === 'number' && maxValue > 0) return maxValue;
    const peak = Math.max(0, ...coloredData.map((d) => d.value));
    if (peak <= 0) return 100;
    return peak * 1.15;
  }, [coloredData, maxValue]);

  const totalSum = useMemo(
    () => coloredData.reduce((sum, item) => sum + item.value, 0),
    [coloredData]
  );

  // Dimensions for Bar & Line SVG
  const vbWidth = 600;
  const vbHeight = 220;
  const padLeft = 56;
  const padRight = 22;
  const padTop = 26;
  const padBottom = 38;
  const plotW = vbWidth - padLeft - padRight;
  const plotH = vbHeight - padTop - padBottom;
  const baseY = padTop + plotH;

  const yTicks = [1, 0.75, 0.5, 0.25, 0].map((ratio) => ({
    ratio,
    value: computedMax * ratio,
    y: padTop + plotH * (1 - ratio),
  }));

  const formatAxisTick = (val: number) => {
    if (val === 0) return '0';
    if (unitSuffix === '%') return `${Math.round(val)}%`;
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1_000) return `${Math.round(val / 1_000)}k`;
    return `${Math.round(val)}`;
  };

  // Line coordinates
  const linePoints = useMemo(() => {
    const count = coloredData.length;
    if (count === 0) return [];
    return coloredData.map((d, idx) => {
      const x =
        count === 1
          ? padLeft + plotW / 2
          : padLeft + (idx / (count - 1)) * plotW;
      const clampedRatio = computedMax > 0 ? Math.min(1, d.value / computedMax) : 0;
      const y = baseY - clampedRatio * plotH;
      return { ...d, x, y, idx };
    });
  }, [coloredData, computedMax, padLeft, plotW, baseY, plotH]);

  const pieSlices = useMemo(() => {
    if (totalSum <= 0) return [];
    let currentAngle = 0;
    return coloredData
      .filter((d) => d.value > 0)
      .map((d, idx) => {
        const share = d.value / totalSum;
        const sweep = share * 360;
        const startAngle = currentAngle;
        const endAngle = currentAngle + sweep;
        currentAngle = endAngle;
        return {
          ...d,
          idx,
          sharePct: Math.round(share * 1000) / 10,
          startAngle,
          endAngle,
          isFullCircle: sweep >= 359.95,
          path:
            sweep >= 359.95
              ? ''
              : describePieSlice(110, 110, 88, 42, startAngle, endAngle),
        };
      });
  }, [coloredData, totalSum]);

  const hoveredItem = hoveredIdx !== null ? coloredData[hoveredIdx] : null;

  return (
    <div className="space-y-4">
      {(title || subtitle || headerRight || onModeChange) && (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          {(title || subtitle) && (
            <div className="min-w-0">
              {title && (
                <h3 className="truncate font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {headerRight}
            {onModeChange && <ChartTypeSwitcher mode={mode} onChange={onModeChange} />}
          </div>
        </div>
      )}

      {coloredData.length === 0 ? (
        <div
          className="flex items-center justify-center rounded-lg border border-dashed border-slate-200 px-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400"
          style={{ height }}
        >
          {emptyMessage}
        </div>
      ) : mode === 'pie' ? (
        <div className="grid grid-cols-1 items-center gap-5 md:grid-cols-12">
          <div className="relative flex items-center justify-center md:col-span-5">
            {totalSum <= 0 ? (
              <div
                className="flex h-48 w-48 items-center justify-center rounded-full border-4 border-dashed border-slate-200 text-xs text-slate-400 dark:border-slate-700"
              >
                Zero totals
              </div>
            ) : (
              <svg
                viewBox="0 0 220 220"
                className="h-52 w-52 overflow-visible"
                role="img"
                aria-label={title || 'Pie analytics chart'}
              >
                {pieSlices.map((slice, sIdx) => {
                  const isHovered = hoveredIdx === sIdx;
                  return slice.isFullCircle ? (
                    <g
                      key={slice.id || slice.label}
                      onMouseEnter={() => setHoveredIdx(sIdx)}
                      onMouseLeave={() => setHoveredIdx(null)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx="110"
                        cy="110"
                        r="88"
                        fill={slice.color}
                        opacity={hoveredIdx !== null && !isHovered ? 0.65 : 1}
                      />
                      <circle cx="110" cy="110" r="42" className="fill-white dark:fill-slate-900" />
                    </g>
                  ) : (
                    <path
                      key={slice.id || slice.label}
                      d={slice.path}
                      fill={slice.color}
                      stroke="#FFFFFF"
                      strokeWidth={1.75}
                      opacity={hoveredIdx !== null && !isHovered ? 0.65 : 1}
                      style={{
                        transform: isHovered ? 'scale(1.045)' : 'scale(1)',
                        transformOrigin: '110px 110px',
                        transition: 'transform 160ms ease, opacity 160ms ease',
                      }}
                      className="cursor-pointer dark:stroke-slate-900"
                      onMouseEnter={() => setHoveredIdx(sIdx)}
                      onMouseLeave={() => setHoveredIdx(null)}
                    />
                  );
                })}
                {/* Center donut summary */}
                <text
                  x="110"
                  y="105"
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px] font-semibold uppercase tracking-wider dark:fill-slate-400"
                >
                  {hoveredIdx !== null && pieSlices[hoveredIdx]
                    ? `${pieSlices[hoveredIdx].sharePct}%`
                    : `${pieSlices.length} Items`}
                </text>
                <text
                  x="110"
                  y="123"
                  textAnchor="middle"
                  className="fill-slate-900 font-mono text-[12px] font-bold tabular-nums dark:fill-slate-100"
                >
                  {hoveredIdx !== null && pieSlices[hoveredIdx]
                    ? fmt(pieSlices[hoveredIdx].value)
                    : unitSuffix === '%'
                    ? `${Math.round((totalSum / Math.max(1, pieSlices.length)) * 10) / 10}% avg`
                    : fmt(totalSum)}
                </text>
              </svg>
            )}
          </div>

          <div className="space-y-2 md:col-span-7">
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {coloredData.map((item, idx) => {
                const sharePct =
                  totalSum > 0 ? Math.round((item.value / totalSum) * 1000) / 10 : 0;
                const active = hoveredIdx === idx;
                return (
                  <div
                    key={item.id || `${item.label}-${idx}`}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs transition-colors ${
                      active
                        ? 'border-slate-300 bg-slate-50 dark:border-slate-600 dark:bg-slate-800/70'
                        : 'border-slate-100 bg-white dark:border-slate-800 dark:bg-slate-950/50'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-3 w-3 shrink-0 rounded-sm"
                        style={{ backgroundColor: item.color }}
                      />
                      <div className="min-w-0">
                        <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">
                          {item.label}
                        </span>
                        {item.secondaryLabel && (
                          <span className="block truncate text-[10px] text-slate-500 dark:text-slate-400">
                            {item.secondaryLabel}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {fmt(item.value)}
                      </span>
                      <span className="ml-2 text-[11px] font-semibold" style={{ color: item.color }}>
                        {sharePct}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : mode === 'line' ? (
        <div className="space-y-3">
          <div className="relative w-full" style={{ height }}>
            <svg
              viewBox={`0 0 ${vbWidth} ${vbHeight}`}
              className="h-full w-full overflow-visible"
              role="img"
              aria-label={title || 'Line analytics chart'}
            >
              <defs>
                <linearGradient id={`line-stroke-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
                  {linePoints.length <= 1 ? (
                    <>
                      <stop offset="0%" stopColor={VIBRANT_CHART_PALETTE[0]} />
                      <stop offset="100%" stopColor={VIBRANT_CHART_PALETTE[4]} />
                    </>
                  ) : (
                    linePoints.map((pt, idx) => (
                      <stop
                        key={pt.label + idx}
                        offset={`${Math.round((idx / Math.max(1, linePoints.length - 1)) * 100)}%`}
                        stopColor={pt.color}
                      />
                    ))
                  )}
                </linearGradient>
                <linearGradient id={`area-fill-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#2563EB" stopOpacity="0.24" />
                  <stop offset="50%" stopColor="#8B5CF6" stopOpacity="0.12" />
                  <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Y-Axis gridlines */}
              {yTicks.map((tick) => (
                <g key={tick.ratio}>
                  <line
                    x1={padLeft}
                    y1={tick.y}
                    x2={vbWidth - padRight}
                    y2={tick.y}
                    stroke="rgba(148, 163, 184, 0.28)"
                    strokeDasharray={tick.ratio === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 8}
                    y={tick.y + 3.5}
                    textAnchor="end"
                    className="fill-slate-400 font-mono text-[10px] tabular-nums"
                  >
                    {formatAxisTick(tick.value)}
                  </text>
                </g>
              ))}

              {/* Area fill under line */}
              {linePoints.length > 1 && (
                <polygon
                  fill={`url(#area-fill-${uid})`}
                  points={[
                    `${linePoints[0].x},${baseY}`,
                    ...linePoints.map((p) => `${p.x},${p.y}`),
                    `${linePoints[linePoints.length - 1].x},${baseY}`,
                  ].join(' ')}
                />
              )}

              {/* Polyline */}
              {linePoints.length > 1 && (
                <polyline
                  fill="none"
                  stroke={`url(#line-stroke-${uid})`}
                  strokeWidth={3}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={linePoints.map((p) => `${p.x},${p.y}`).join(' ')}
                />
              )}

              {/* Vertical hover crosshair */}
              {hoveredIdx !== null && linePoints[hoveredIdx] && (
                <line
                  x1={linePoints[hoveredIdx].x}
                  y1={padTop}
                  x2={linePoints[hoveredIdx].x}
                  y2={baseY}
                  stroke={linePoints[hoveredIdx].color}
                  strokeDasharray="3 3"
                  strokeWidth={1.5}
                />
              )}

              {/* Data points & X labels */}
              {linePoints.map((pt, idx) => {
                const isHovered = hoveredIdx === idx;
                const showLabel =
                  linePoints.length <= 9 ||
                  idx === 0 ||
                  idx === linePoints.length - 1 ||
                  idx % Math.ceil(linePoints.length / 7) === 0;
                return (
                  <g
                    key={pt.id || `${pt.label}-${idx}`}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className="cursor-pointer"
                  >
                    {/* Wide invisible hit target */}
                    <rect
                      x={pt.x - 16}
                      y={padTop}
                      width={32}
                      height={plotH + 22}
                      fill="transparent"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isHovered ? 6.5 : 4.5}
                      fill={pt.color}
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    />
                    {showLabel && (
                      <text
                        x={pt.x}
                        y={baseY + 18}
                        textAnchor="middle"
                        className="fill-slate-500 font-mono text-[10px] tabular-nums dark:fill-slate-400"
                      >
                        {pt.shortLabel}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Tooltip */}
              {hoveredIdx !== null && linePoints[hoveredIdx] && hoveredItem && (() => {
                const pt = linePoints[hoveredIdx];
                const text = `${pt.label}: ${fmt(pt.value)}`;
                const boxW = Math.min(260, Math.max(120, text.length * 6.6 + 20));
                const tx = Math.max(
                  padLeft,
                  Math.min(vbWidth - boxW - 6, pt.x - boxW / 2)
                );
                const ty = Math.max(2, pt.y - 34);
                return (
                  <g className="pointer-events-none">
                    <rect
                      x={tx}
                      y={ty}
                      width={boxW}
                      height={24}
                      rx={6}
                      fill="#0F172A"
                    />
                    <text
                      x={tx + boxW / 2}
                      y={ty + 15.5}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      className="font-mono text-[10.5px] font-semibold tabular-nums"
                    >
                      {text}
                    </text>
                  </g>
                );
              })()}
            </svg>
          </div>
          {showLegend && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-2.5 text-[11px] dark:border-slate-800">
              {coloredData.slice(0, 8).map((item, idx) => (
                <div key={item.id || `${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="text-slate-600 dark:text-slate-300">{item.label}:</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {fmt(item.value)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Bar Graph */
        <div className="space-y-3">
          <div className="relative w-full" style={{ height }}>
            <svg
              viewBox={`0 0 ${vbWidth} ${vbHeight}`}
              className="h-full w-full overflow-visible"
              role="img"
              aria-label={title || 'Bar analytics chart'}
            >
              {/* Y-Axis gridlines */}
              {yTicks.map((tick) => (
                <g key={tick.ratio}>
                  <line
                    x1={padLeft}
                    y1={tick.y}
                    x2={vbWidth - padRight}
                    y2={tick.y}
                    stroke="rgba(148, 163, 184, 0.28)"
                    strokeDasharray={tick.ratio === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 8}
                    y={tick.y + 3.5}
                    textAnchor="end"
                    className="fill-slate-400 font-mono text-[10px] tabular-nums"
                  >
                    {formatAxisTick(tick.value)}
                  </text>
                </g>
              ))}

              {coloredData.map((d, idx) => {
                const colW = plotW / Math.max(1, coloredData.length);
                const barW = Math.min(44, Math.max(10, colW * 0.56));
                const x = padLeft + idx * colW + (colW - barW) / 2;
                const clampedRatio = computedMax > 0 ? Math.min(1, d.value / computedMax) : 0;
                const barH = d.value > 0 ? Math.max(4, clampedRatio * plotH) : 2;
                const y = baseY - barH;
                const isHovered = hoveredIdx === idx;
                const showLabel =
                  coloredData.length <= 10 ||
                  idx === 0 ||
                  idx === coloredData.length - 1 ||
                  idx % Math.ceil(coloredData.length / 8) === 0;

                return (
                  <g
                    key={d.id || `${d.label}-${idx}`}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={barH}
                      rx={4}
                      fill={d.color}
                      opacity={hoveredIdx !== null && !isHovered ? 0.62 : 1}
                    />
                    {showLabel && (
                      <text
                        x={x + barW / 2}
                        y={baseY + 18}
                        textAnchor="middle"
                        className="fill-slate-500 font-mono text-[10px] tabular-nums dark:fill-slate-400"
                      >
                        {d.shortLabel}
                      </text>
                    )}
                    {isHovered && (
                      <g className="pointer-events-none">
                        {(() => {
                          const text = d.secondaryLabel
                            ? `${d.label}: ${fmt(d.value)} (${d.secondaryLabel})`
                            : `${d.label}: ${fmt(d.value)}`;
                          const boxW = Math.min(280, Math.max(120, text.length * 6.5 + 20));
                          const tx = Math.max(
                            padLeft,
                            Math.min(vbWidth - boxW - 6, x + barW / 2 - boxW / 2)
                          );
                          const ty = Math.max(2, y - 30);
                          return (
                            <>
                              <rect
                                x={tx}
                                y={ty}
                                width={boxW}
                                height={24}
                                rx={6}
                                fill="#0F172A"
                              />
                              <text
                                x={tx + boxW / 2}
                                y={ty + 15.5}
                                textAnchor="middle"
                                fill="#FFFFFF"
                                className="font-mono text-[10.5px] font-semibold tabular-nums"
                              >
                                {text}
                              </text>
                            </>
                          );
                        })()}
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          {showLegend && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-2.5 text-[11px] dark:border-slate-800">
              {coloredData.slice(0, 8).map((item, idx) => (
                <div key={item.id || `${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="text-slate-600 dark:text-slate-300">{item.label}:</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {fmt(item.value)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
