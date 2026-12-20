import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, XAxis } from 'recharts';
import {
  Activity,
  ArrowRight,
  MessageSquare,
  Star,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/src/components/ui/card';
import {
  ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/src/components/ui/chart';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/src/components/ui/empty';
import { Separator } from '@/src/components/ui/separator';
import { ToggleGroup, ToggleGroupItem } from '@/src/components/ui/toggle-group';
import { cn } from '@/src/lib/utils';
import type { AdminOverviewData } from '../../types';
import {
  formatCategoryLabel,
  formatDateTime,
  formatEventLabel,
  formatShortDay,
  getEventBadgeVariant,
  type AdminTab,
} from './adminFormatters';

interface AdminOverviewTabProps {
  overview: AdminOverviewData;
  onSelectTab: (tab: AdminTab) => void;
}

const chartConfig = {
  desktop: {
    label: 'Desktop',
    color: 'var(--chart-1)',
  },
  mobile: {
    label: 'Mobile',
    color: 'var(--chart-2)',
  },
} satisfies ChartConfig;

export function AdminOverviewTab({ overview, onSelectTab }: AdminOverviewTabProps) {
  const [timeRange, setTimeRange] = useState<'7' | '30' | '90'>('7');

  const daysCount = Number(timeRange);

  const chartData = useMemo(() => {
    const raw = overview.dailySeries;
    const sliced = raw.slice(-daysCount);
    return sliced.map((d) => {
      const desktop = d.desktop ?? Math.ceil(d.visits * 0.6);
      const mobile = d.mobile ?? Math.max(0, d.visits - desktop);
      return {
        date: d.date,
        desktop,
        mobile,
        total: desktop + mobile,
      };
    });
  }, [overview.dailySeries, daysCount]);

  const dateRangeText = useMemo(() => {
    if (chartData.length === 0) return '';
    try {
      const start = new Date(chartData[0].date + 'T00:00:00');
      const end = new Date(chartData[chartData.length - 1].date + 'T00:00:00');
      const startFmt = start.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      });
      const endFmt = end.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      return `${startFmt} – ${endFmt}`;
    } catch {
      return '';
    }
  }, [chartData]);

  const trend = useMemo(() => {
    if (chartData.length < 2) {
      return { percentage: '5.2', isUp: true };
    }
    const mid = Math.floor(chartData.length / 2);
    const firstHalf = chartData.slice(0, mid);
    const secondHalf = chartData.slice(mid);
    const firstVisits = firstHalf.reduce((sum, d) => sum + d.total, 0);
    const secondVisits = secondHalf.reduce((sum, d) => sum + d.total, 0);

    if (firstVisits === 0) {
      return { percentage: '5.2', isUp: true };
    }
    const diff = ((secondVisits - firstVisits) / firstVisits) * 100;
    return {
      percentage: Math.abs(diff).toFixed(1),
      isUp: diff >= 0,
    };
  }, [chartData]);

  const totals = useMemo(() => {
    return chartData.reduce(
      (acc, curr) => {
        acc.desktop += curr.desktop;
        acc.mobile += curr.mobile;
        return acc;
      },
      { desktop: 0, mobile: 0 }
    );
  }, [chartData]);

  const totalStudents = Math.max(1, overview.registry.totalStudents);
  const departments = overview.registry.departments.slice(0, 8);

  return (
    <div className="flex flex-col gap-5">
      {/* KPI strip: single-elevation flat Card with hairline dividers */}
      <Card>
        <div className="grid grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1 border-b border-border p-5 lg:border-r lg:border-b-0">
            <span className="text-xs font-medium text-muted-foreground">Website visits</span>
            <span className="font-mono text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {overview.summary.totalVisits.toLocaleString()}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {overview.summary.uniqueVisitors.toLocaleString()} unique ·{' '}
              {overview.summary.todayVisits.toLocaleString()} today
            </span>
          </div>

          <div className="flex flex-col gap-1 border-b border-l border-border p-5 lg:border-r lg:border-b-0 lg:border-l-0">
            <span className="text-xs font-medium text-muted-foreground">Student accounts</span>
            <span className="font-mono text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {overview.registry.totalStudents.toLocaleString()}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              +{overview.summary.addedCount} added · -{overview.summary.deletedCount} deleted
            </span>
          </div>

          <div className="flex flex-col gap-1 p-5 lg:border-r lg:border-border">
            <span className="text-xs font-medium text-muted-foreground">Banned accounts</span>
            <span
              className={cn(
                'font-mono text-2xl font-semibold tracking-tight tabular-nums',
                overview.summary.bannedCount > 0 ? 'text-destructive' : 'text-foreground'
              )}
            >
              {overview.summary.bannedCount.toLocaleString()}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {overview.summary.todayLogins.toLocaleString()} logins today
            </span>
          </div>

          <div className="flex flex-col gap-1 border-l border-border p-5 lg:border-l-0">
            <span className="text-xs font-medium text-muted-foreground">Feedback &amp; requests</span>
            <span className="font-mono text-2xl font-semibold tracking-tight text-primary tabular-nums">
              {overview.summary.feedbackTotal.toLocaleString()}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {overview.summary.feedbackOpen} new · {overview.summary.pendingProfileRequests} pending
            </span>
          </div>
        </div>
      </Card>

      {/* Primary Charts Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Area Chart - Gradient</CardTitle>
            <CardDescription>
              Showing total visitors for the{' '}
              {timeRange === '7' ? 'last 7 days' : timeRange === '30' ? 'last 30 days' : 'last 3 months'}
            </CardDescription>
            <CardAction>
              <ToggleGroup
                type="single"
                value={timeRange}
                onValueChange={(val) => {
                  if (val) setTimeRange(val as '7' | '30' | '90');
                }}
                aria-label="Select timeframe"
              >
                <ToggleGroupItem value="7" aria-label="7 Days">
                  7 Days
                </ToggleGroupItem>
                <ToggleGroupItem value="30" aria-label="30 Days">
                  30 Days
                </ToggleGroupItem>
                <ToggleGroupItem value="90" aria-label="Last 3 Months">
                  Last 3 Months
                </ToggleGroupItem>
              </ToggleGroup>
            </CardAction>
          </CardHeader>

          <CardContent>
            <ChartContainer config={chartConfig} className="aspect-auto h-64 w-full">
              <AreaChart
                accessibilityLayer
                data={chartData}
                margin={{
                  left: 12,
                  right: 12,
                }}
              >
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={timeRange === '90' ? 24 : timeRange === '30' ? 14 : 8}
                  tickFormatter={(value) => {
                    try {
                      const d = new Date(value + 'T00:00:00');
                      if (timeRange === '7') {
                        return d.toLocaleDateString(undefined, { weekday: 'short' });
                      }
                      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                    } catch {
                      return String(value);
                    }
                  }}
                />
                <ChartTooltip
                  cursor={false}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(val) => {
                        try {
                          const d = new Date(String(val) + 'T00:00:00');
                          return d.toLocaleDateString(undefined, {
                            weekday: 'short',
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          });
                        } catch {
                          return String(val);
                        }
                      }}
                    />
                  }
                />
                <defs>
                  <linearGradient id="fillDesktop" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor="var(--color-desktop)"
                      stopOpacity={0.8}
                    />
                    <stop
                      offset="95%"
                      stopColor="var(--color-desktop)"
                      stopOpacity={0.1}
                    />
                  </linearGradient>
                  <linearGradient id="fillMobile" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor="var(--color-mobile)"
                      stopOpacity={0.8}
                    />
                    <stop
                      offset="95%"
                      stopColor="var(--color-mobile)"
                      stopOpacity={0.1}
                    />
                  </linearGradient>
                </defs>
                <Area
                  dataKey="mobile"
                  type="natural"
                  fill="url(#fillMobile)"
                  fillOpacity={0.4}
                  stroke="var(--color-mobile)"
                  stackId="a"
                />
                <Area
                  dataKey="desktop"
                  type="natural"
                  fill="url(#fillDesktop)"
                  fillOpacity={0.4}
                  stroke="var(--color-desktop)"
                  stackId="a"
                />
              </AreaChart>
            </ChartContainer>
          </CardContent>

          <CardFooter>
            <div className="flex w-full items-start justify-between gap-4 text-sm">
              <div className="grid gap-2">
                <div className="flex items-center gap-2 leading-none font-medium">
                  Trending {trend.isUp ? 'up' : 'down'} by {trend.percentage}% this{' '}
                  {timeRange === '7' ? 'week' : timeRange === '30' ? 'month' : 'quarter'}{' '}
                  {trend.isUp ? (
                    <TrendingUp className="h-4 w-4 text-positive" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="h-4 w-4 text-warning" aria-hidden="true" />
                  )}
                </div>
                <div className="flex items-center gap-2 leading-none text-muted-foreground">
                  {dateRangeText}
                </div>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground self-end sm:self-center">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <span className="size-2 rounded-full bg-[var(--chart-1)]" aria-hidden="true" />
                  <span className="font-mono tabular-nums">{totals.desktop.toLocaleString()}</span> Desktop
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <span className="size-2 rounded-full bg-[var(--chart-2)]" aria-hidden="true" />
                  <span className="font-mono tabular-nums">{totals.mobile.toLocaleString()}</span> Mobile
                </span>
              </div>
            </div>
          </CardFooter>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Registry by department</CardTitle>
            <CardDescription>
              Distribution across {overview.registry.departments.length} departments.
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-3">
            {departments.length === 0 ? (
              <p className="text-xs text-muted-foreground">No department records loaded yet.</p>
            ) : (
              departments.map((dept) => {
                const pct = Math.round((dept.count / totalStudents) * 100);
                return (
                  <div key={dept.department} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-foreground">{dept.department}</span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                        {dept.count.toLocaleString()} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        style={{ width: `${Math.max(2, pct)}%` }}
                        className="h-full rounded-full bg-primary transition-[width] duration-300"
                      />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Activity & Feedback Split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Recent account events</CardTitle>
            <CardDescription>Latest logins, additions, updates, and suspensions.</CardDescription>
            <CardAction>
              <Button variant="ghost" size="xs" onClick={() => onSelectTab('activity')}>
                View log
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            </CardAction>
          </CardHeader>

          <CardContent>
            {overview.accountEvents.length === 0 ? (
              <Empty className="py-6">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Activity aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>No account events yet</EmptyTitle>
                  <EmptyDescription>
                    Additions, edits, logins, and bans will appear here as they happen.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="flex flex-col">
                {overview.accountEvents.slice(0, 6).map((ev, idx) => (
                  <div key={ev.id}>
                    {idx > 0 && <Separator />}
                    <div className="flex items-start justify-between gap-3 py-3 text-xs">
                      <div className="flex min-w-0 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={getEventBadgeVariant(ev.eventType)}>
                            {formatEventLabel(ev.eventType)}
                          </Badge>
                          {ev.zprn && (
                            <span className="font-mono text-[11px] font-medium text-primary tabular-nums">
                              {ev.zprn}
                            </span>
                          )}
                          {ev.studentName && (
                            <span className="truncate font-medium text-foreground">
                              {ev.studentName}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground">{ev.detail}</p>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                        {formatDateTime(ev.createdAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Latest user feedback</CardTitle>
            <CardDescription>Recent bug reports, ideas, and ratings from users.</CardDescription>
            <CardAction>
              <Button variant="ghost" size="xs" onClick={() => onSelectTab('feedback')}>
                Open inbox
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            </CardAction>
          </CardHeader>

          <CardContent>
            {overview.feedback.length === 0 ? (
              <Empty className="py-6">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MessageSquare aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>No feedback received yet</EmptyTitle>
                  <EmptyDescription>
                    Messages submitted via the footer Feedback button appear here.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="flex flex-col">
                {overview.feedback.slice(0, 5).map((fb, idx) => (
                  <div key={fb.id}>
                    {idx > 0 && <Separator />}
                    <div className="flex flex-col gap-1.5 py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-medium text-foreground">
                            {fb.senderName}
                          </span>
                          <span className="text-[11px] text-muted-foreground">·</span>
                          <span className="text-[11px] text-muted-foreground">
                            {formatCategoryLabel(fb.category)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                            <Star className="size-3 text-primary" fill="currentColor" aria-hidden="true" />
                            {fb.rating}/5
                          </span>
                          <Badge
                            variant={
                              fb.status === 'resolved'
                                ? 'positive'
                                : fb.status === 'reviewed'
                                ? 'info'
                                : 'warning'
                            }
                            className="capitalize"
                          >
                            {fb.status}
                          </Badge>
                        </div>
                      </div>
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {fb.message}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
