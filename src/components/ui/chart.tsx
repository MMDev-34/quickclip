import * as React from 'react';
import { ResponsiveContainer, Tooltip as RechartsTooltip } from 'recharts';
import { cn } from '@/src/lib/utils';

export interface ChartConfigItem {
  label?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  color?: string;
}

export type ChartConfig = Record<string, ChartConfigItem>;

interface ChartContextValue {
  config: ChartConfig;
}

const ChartContext = React.createContext<ChartContextValue | null>(null);

export function useChart(): ChartContextValue {
  const ctx = React.useContext(ChartContext);
  if (!ctx) {
    throw new Error('useChart must be used within a ChartContainer');
  }
  return ctx;
}

export interface ChartContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  config: ChartConfig;
  children: React.ReactElement;
}

export function ChartContainer({
  id,
  className,
  children,
  config,
  style,
  ...props
}: ChartContainerProps) {
  const autoId = React.useId();
  const chartId = `chart-${id || autoId.replace(/:/g, '')}`;

  // Generate dynamic CSS variables for chart items (--color-desktop, etc.)
  const cssVars = React.useMemo(() => {
    const vars: Record<string, string> = {};
    for (const [key, item] of Object.entries(config)) {
      if (item.color) {
        vars[`--color-${key}`] = item.color;
      }
    }
    return vars;
  }, [config]);

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        id={chartId}
        style={{ ...cssVars, ...style }}
        className={cn(
          'flex aspect-[16/9] w-full items-center justify-center text-xs',
          '[&_.recharts-cartesian-axis-tick-value]:fill-muted-foreground [&_.recharts-cartesian-axis-tick-value]:font-mono [&_.recharts-cartesian-axis-tick-value]:text-[11px]',
          '[&_.recharts-cartesian-grid-line]:stroke-border/40',
          className
        )}
        {...props}
      >
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

export const ChartTooltip = RechartsTooltip;

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    dataKey?: string | number;
    name?: string;
    value?: number | string;
    color?: string;
    payload?: Record<string, unknown>;
  }>;
  label?: string | number;
  hideLabel?: boolean;
  className?: string;
  labelFormatter?: (label: unknown, payload?: unknown) => React.ReactNode;
}

export function ChartTooltipContent({
  active,
  payload,
  label,
  hideLabel = false,
  className,
  labelFormatter,
}: CustomTooltipProps) {
  const { config } = useChart();

  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const formattedLabel = labelFormatter ? labelFormatter(label, payload) : label;

  return (
    <div
      className={cn(
        'min-w-[130px] rounded-lg border border-border/80 bg-background/95 px-3 py-2 text-xs shadow-md backdrop-blur-sm',
        className
      )}
    >
      {!hideLabel && formattedLabel && (
        <p className="mb-1.5 font-medium text-foreground">{formattedLabel}</p>
      )}
      <div className="flex flex-col gap-1.5">
        {payload.map((entry, index) => {
          const key = String(entry.dataKey || entry.name || index);
          const itemConfig = config[key];
          const labelText = itemConfig?.label ?? entry.name ?? key;
          const dotColor = entry.color || itemConfig?.color || 'var(--primary)';

          return (
            <div key={key} className="flex items-center justify-between gap-3 text-[11px]">
              <div className="flex items-center gap-1.5">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: dotColor }}
                  aria-hidden="true"
                />
                <span className="text-muted-foreground">{labelText}</span>
              </div>
              <span className="font-mono font-medium text-foreground tabular-nums">
                {typeof entry.value === 'number'
                  ? entry.value.toLocaleString()
                  : entry.value}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
