'use client';
// Repent Enterprise — reports & analytics hub: run any report over a date range
// and branch scope, with branded KPI cards, charts (trend, ranking, share
// donuts, expiry buckets), auto-computed key insights, and a full export suite
// (CSV, branded Excel, branded PDF, print sheet, JSON). All figures come from
// the server-side reports engine — nothing is fabricated client-side.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useMemo, useState } from 'react';
import { apiGet, qs, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { PageHeader, Money, Loading, EmptyState, formatDate, Badge2, StatCard, formatMoney } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import {
  Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Pie, PieChart, XAxis, YAxis,
} from 'recharts';
import { useToast } from '@/hooks/use-toast';
import {
  BarChart3, Play, CalendarRange, Download, ChevronDown, FileSpreadsheet, FileText, Printer, Braces,
  Lightbulb, Receipt, Package, Boxes, Users, Wallet, TrendingUp, Tags, ShoppingCart, Repeat2, Landmark,
  LineChart, BarChartHorizontal, PieChart as PieChartIcon, Activity, Store, Globe, Layers, ShoppingBag,
} from 'lucide-react';

type Column = { key: string; label: string; kind: string; summarize?: boolean };
type ReportData = {
  type: string; title: string; columns: Column[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, number | null> | null;
  meta: Record<string, any>;
};
type Row = Record<string, string | number | null>;
type Channel = 'all' | 'online' | 'physical';

const REPORTS: { key: string; label: string; dates: boolean; days?: number; channel?: boolean; description: string }[] = [
  { key: 'sales_summary', label: 'Sales Summary', dates: true, channel: true, description: 'Daily transactions, gross sales, discounts, returns, net and tax — per channel.' },
  { key: 'sales_by_product', label: 'Sales by Product', dates: true, channel: true, description: 'Top products by quantity and revenue in the period — per channel.' },
  { key: 'sales_by_category', label: 'Sales by Category', dates: true, channel: true, description: 'Revenue split across the category tree — per channel.' },
  { key: 'sales_by_cashier', label: 'Sales by Cashier', dates: true, description: 'Transactions and revenue per staff member (in-store).' },
  { key: 'sales_by_payment', label: 'Payments Mix', dates: true, channel: true, description: 'Totals per payment method with pending verification counts.' },
  { key: 'inventory_valuation', label: 'Inventory Valuation', dates: false, description: 'Stock on hand valued at cost, top 100 by value.' },
  { key: 'expiring', label: 'Expiring Stock', dates: false, days: 30, description: 'Batches expiring within N days, valued at cost.' },
  { key: 'slow_moving', label: 'Slow Moving', dates: false, days: 60, description: 'Products in stock with zero sales in N days.' },
  { key: 'customer_analytics', label: 'Customer Analytics', dates: true, channel: true, description: 'Repeat and new customers, average spend, top customers.' },
];

const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--color-navy-400)', 'var(--color-gold-300)'];

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

const maj = (minor: number | null | undefined) => Number(minor ?? 0) / 100;
const fmtMaj = (n: number) => n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (n: number) => n.toLocaleString('en-GH');
const axisMoney = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : String(Math.round(v)));
const trunc = (s: string, n = 22) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '—');

function renderCell(col: Column, v: string | number | null): React.ReactNode {
  if (v === null || v === undefined || v === '') return <span className="text-muted-foreground">—</span>;
  switch (col.kind) {
    case 'money': return <Money minor={Number(v)} />;
    case 'qty': case 'int': return <span className="tabular-nums">{Number(v).toLocaleString('en-GH')}</span>;
    case 'pct': return <span>{(Number(v) / 100).toFixed(2)}%</span>;
    case 'date': return <span className="whitespace-nowrap">{String(v).slice(0, 10)}</span>;
    case 'datetime': return <span className="whitespace-nowrap text-muted-foreground">{formatDate(String(v))}</span>;
    default: return <span>{String(v)}</span>;
  }
}

function cellText(col: Column, v: string | number | null): string {
  if (v === null || v === undefined || v === '') return '';
  if (col.kind === 'money') return fmtMaj(Number(v));
  if (col.kind === 'pct') return `${(Number(v) / 100).toFixed(2)}%`;
  if (col.kind === 'date') return String(v).slice(0, 10);
  if (col.kind === 'datetime') return formatDate(String(v));
  return String(v);
}

// ============================== Chart building blocks ==============================

const trendConfig = {
  gross: { label: 'Gross Sales', color: 'var(--chart-1)' },
  net: { label: 'Net Sales', color: 'var(--chart-2)' },
  transactions: { label: 'Transactions', color: 'var(--chart-3)' },
} satisfies ChartConfig;

function TrendChart({ rows, ccy }: { rows: Row[]; ccy: string }) {
  const data = useMemo(() => rows.map((r) => ({
    day: new Date(String(r.date)).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
    gross: maj(r.gross as number),
    net: maj(r.net as number),
    transactions: Number(r.transactions ?? 0),
  })), [rows]);
  return (
    <ChartContainer config={trendConfig} className="h-72 w-full">
      <ComposedChart data={data} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
        <defs>
          <linearGradient id="fillGross" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-gross)" stopOpacity={0.35} />
            <stop offset="95%" stopColor="var(--color-gross)" stopOpacity={0.03} />
          </linearGradient>
          <linearGradient id="fillNet" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-net)" stopOpacity={0.5} />
            <stop offset="95%" stopColor="var(--color-net)" stopOpacity={0.05} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis yAxisId="money" tickLine={false} axisLine={false} width={52} tickFormatter={axisMoney} />
        <YAxis yAxisId="tx" orientation="right" tickLine={false} axisLine={false} width={34} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => (
          <div className="flex w-full items-center justify-between gap-4">
            <span className="text-muted-foreground">{trendConfig[name as keyof typeof trendConfig]?.label ?? name}</span>
            <span className="text-foreground font-mono font-medium tabular-nums">
              {name === 'transactions' ? fmtInt(Number(value)) : `${ccy} ${fmtMaj(Number(value))}`}
            </span>
          </div>
        )} />} />
        <Area yAxisId="money" dataKey="gross" type="monotone" stroke="var(--color-gross)" strokeWidth={1.5} fill="url(#fillGross)" />
        <Area yAxisId="money" dataKey="net" type="monotone" stroke="var(--color-net)" strokeWidth={2} fill="url(#fillNet)" />
        <Bar yAxisId="tx" dataKey="transactions" fill="var(--color-transactions)" radius={[3, 3, 0, 0]} maxBarSize={18} opacity={0.75} />
      </ComposedChart>
    </ChartContainer>
  );
}

// ---------------------------------------------------------------------------
// Task 58 — chart building blocks: the ONLINE trend, the CHANNEL-combined
// trend, generic VERTICAL BARS, a genuine HISTOGRAM (frequency of rows per
// value bucket), and the channel-split / fulfilment donuts.
// ---------------------------------------------------------------------------

const onlineTrendConfig = {
  net: { label: 'Net payable', color: 'var(--chart-1)' },
  gross: { label: 'Items value', color: 'var(--chart-5)' },
  orders: { label: 'Orders', color: 'var(--chart-3)' },
} satisfies ChartConfig;

function OnlineTrendChart({ rows, ccy }: { rows: Row[]; ccy: string }) {
  const data = useMemo(() => rows.map((r) => ({
    day: new Date(String(r.date)).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
    net: maj(r.net as number),
    gross: maj(r.gross as number),
    orders: Number(r.orders ?? 0),
  })), [rows]);
  return (
    <ChartContainer config={onlineTrendConfig} className="h-72 w-full">
      <ComposedChart data={data} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
        <defs>
          <linearGradient id="fillOnlNet" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-net)" stopOpacity={0.45} />
            <stop offset="95%" stopColor="var(--color-net)" stopOpacity={0.04} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis yAxisId="money" tickLine={false} axisLine={false} width={52} tickFormatter={axisMoney} />
        <YAxis yAxisId="tx" orientation="right" tickLine={false} axisLine={false} width={34} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => (
          <div className="flex w-full items-center justify-between gap-4">
            <span className="text-muted-foreground">{onlineTrendConfig[name as keyof typeof onlineTrendConfig]?.label ?? name}</span>
            <span className="text-foreground font-mono font-medium tabular-nums">
              {name === 'orders' ? fmtInt(Number(value)) : `${ccy} ${fmtMaj(Number(value))}`}
            </span>
          </div>
        )} />} />
        <Area yAxisId="money" dataKey="gross" type="monotone" stroke="var(--color-gross)" strokeWidth={1.5} fillOpacity={0} />
        <Area yAxisId="money" dataKey="net" type="monotone" stroke="var(--color-net)" strokeWidth={2} fill="url(#fillOnlNet)" />
        <Bar yAxisId="tx" dataKey="orders" fill="var(--color-orders)" radius={[3, 3, 0, 0]} maxBarSize={18} opacity={0.75} />
      </ComposedChart>
    </ChartContainer>
  );
}

const channelTrendConfig = {
  inStoreNet: { label: 'In-store net', color: 'var(--chart-2)' },
  onlineNet: { label: 'Online net', color: 'var(--chart-1)' },
  net: { label: 'Combined net', color: 'var(--chart-4)' },
} satisfies ChartConfig;

function ChannelTrendChart({ rows, ccy }: { rows: Row[]; ccy: string }) {
  const data = useMemo(() => rows.map((r) => ({
    day: new Date(String(r.date)).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
    inStoreNet: maj(r.inStoreNet as number),
    onlineNet: maj(r.onlineNet as number),
    net: maj(r.net as number),
  })), [rows]);
  return (
    <ChartContainer config={channelTrendConfig} className="h-72 w-full">
      <ComposedChart data={data} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
        <defs>
          <linearGradient id="fillPhysNet" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-inStoreNet)" stopOpacity={0.4} />
            <stop offset="95%" stopColor="var(--color-inStoreNet)" stopOpacity={0.03} />
          </linearGradient>
          <linearGradient id="fillOnlNet2" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-onlineNet)" stopOpacity={0.45} />
            <stop offset="95%" stopColor="var(--color-onlineNet)" stopOpacity={0.04} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={axisMoney} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => (
          <div className="flex w-full items-center justify-between gap-4">
            <span className="text-muted-foreground">{channelTrendConfig[name as keyof typeof channelTrendConfig]?.label ?? name}</span>
            <span className="text-foreground font-mono font-medium tabular-nums">{ccy} {fmtMaj(Number(value))}</span>
          </div>
        )} />} />
        <Area dataKey="inStoreNet" type="monotone" stroke="var(--color-inStoreNet)" strokeWidth={1.5} fill="url(#fillPhysNet)" />
        <Area dataKey="onlineNet" type="monotone" stroke="var(--color-onlineNet)" strokeWidth={2} fill="url(#fillOnlNet2)" />
        <Area dataKey="net" type="monotone" stroke="var(--color-net)" strokeWidth={1.5} fillOpacity={0} strokeDasharray="4 3" />
      </ComposedChart>
    </ChartContainer>
  );
}

/** Compact split donut: two named shares with counts (channel split, fulfilment). */
function SplitDonut({ items, ccy, valueLabel, compactLabel }: {
  items: { name: string; value: number; sub?: string }[]; ccy: string; valueLabel: string; compactLabel: string;
}) {
  const data = items.map((i) => ({ ...i, major: maj(i.value) }));
  const total = data.reduce((s, d) => s + d.major, 0);
  return (
    <div className="flex min-w-0 items-center gap-4">
      <ChartContainer config={{ value: { label: valueLabel } }} className="h-32 w-32 shrink-0">
        <PieChart>
          <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => (
            <div className="flex w-full items-center justify-between gap-4">
              <span className="text-muted-foreground">{String(name)}</span>
              <span className="text-foreground font-mono font-medium tabular-nums">{ccy} {fmtMaj(Number(value))} · {pct(Number(value), total)}</span>
            </div>
          )} />} />
          <Pie data={data} dataKey="major" nameKey="name" innerRadius={30} outerRadius={54} paddingAngle={2} strokeWidth={2}>
            {data.map((d, i) => <Cell key={d.name} fill={PALETTE[i % PALETTE.length]} />)}
          </Pie>
        </PieChart>
      </ChartContainer>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{compactLabel}</p>
        {data.map((d, i) => (
          <div key={d.name} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} aria-hidden />
            <span className="truncate">{d.name}{d.sub ? <span className="text-muted-foreground"> · {d.sub}</span> : null}</span>
            <span className="ml-auto shrink-0 font-medium tabular-nums">{pct(d.major, total)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Generic VERTICAL bar chart over { name, value } items. */
function VBarsChart({ items, colorVar, label, ccy, kind = 'money' }: {
  items: { name: string; value: number }[]; colorVar: string; label: string; ccy: string; kind?: 'money' | 'qty';
}) {
  const config = { value: { label, color: colorVar } } satisfies ChartConfig;
  const data = useMemo(() => items.map((i) => ({ name: trunc(i.name, 14), full: i.name, value: kind === 'money' ? maj(i.value) : i.value })), [items, kind]);
  return (
    <ChartContainer config={config} className="h-[340px] w-full">
      <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 46 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={8} interval={0} angle={-32} textAnchor="end" height={58} tickFormatter={(v: string) => trunc(v, 14)} />
        <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={kind === 'money' ? axisMoney : fmtInt} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value, _name, item) => (
          <div className="flex w-full items-center justify-between gap-4">
            <span className="text-muted-foreground">{item?.payload?.full ?? _name}</span>
            <span className="text-foreground font-mono font-medium tabular-nums">
              {kind === 'money' ? `${ccy} ${fmtMaj(Number(value))}` : fmtInt(Number(value))}
            </span>
          </div>
        )} />} />
        <Bar dataKey="value" fill={colorVar} radius={[4, 4, 0, 0]} maxBarSize={48} />
      </BarChart>
    </ChartContainer>
  );
}

/** Genuine HISTOGRAM: rows binned by their value, bars = row counts per bin. */
function HistogramChart({ items, ccy, label, kind = 'money' }: {
  items: { name: string; value: number }[]; ccy: string; label: string; kind?: 'money' | 'qty';
}) {
  const fmtMaj2 = (n: number) => (kind === 'money'
    ? (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(Math.round(n)))
    : fmtInt(n));
  const data = useMemo(() => {
    const vals = items.map((i) => (kind === 'money' ? maj(i.value) : i.value)).filter((v) => Number.isFinite(v));
    if (vals.length === 0) return [] as { from: number; to: number; count: number }[];
    const max = Math.max(...vals);
    const binCount = Math.min(8, Math.max(3, Math.ceil(Math.sqrt(vals.length))));
    const size = max > 0 ? max / binCount : 1;
    const bins = Array.from({ length: binCount }, (_, i) => ({ from: i * size, to: (i + 1) * size, count: 0 }));
    for (const v of vals) {
      let idx = Math.min(binCount - 1, Math.floor(v / (size || 1)));
      if (v === max) idx = binCount - 1;
      bins[idx].count += 1;
    }
    return bins;
  }, [items, kind]);
  const chartData = data.map((b) => ({ ...b, range: `${kind === 'money' ? `${ccy} ` : ''}${fmtMaj2(b.from)}–${fmtMaj2(b.to)}` }));
  const config = { count: { label: 'Rows in bucket', color: 'var(--chart-5)' } } satisfies ChartConfig;
  if (data.length === 0) return <p className="text-sm text-muted-foreground py-10 text-center">No values to bin.</p>;
  return (
    <div>
      <ChartContainer config={config} className="h-64 w-full">
        <BarChart data={chartData} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="range" tickLine={false} axisLine={false} tickMargin={8} interval={0} />
          <YAxis tickLine={false} axisLine={false} width={34} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent formatter={(value, _name, item) => (
            <div className="flex w-full items-center justify-between gap-4">
              <span className="text-muted-foreground">{label} {item?.payload?.range}</span>
              <span className="text-foreground font-mono font-medium tabular-nums">{fmtInt(Number(value))} row{Number(value) === 1 ? '' : 's'}</span>
            </div>
          )} />} />
          <Bar dataKey="count" fill="var(--chart-5)" radius={[4, 4, 0, 0]} maxBarSize={56} />
        </BarChart>
      </ChartContainer>
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
        Distribution: how many {label.toLowerCase()} fall into each value bucket.
      </p>
    </div>
  );
}

/** The chart-format segmented control (Task 58): trend / bars / vertical / histogram / donut. */
type ChartFormat = 'trend' | 'bars' | 'hbars' | 'vbars' | 'histogram' | 'donut' | 'buckets';

const FORMAT_META: Record<ChartFormat, { label: string; icon: React.ReactNode }> = {
  trend: { label: 'Trend', icon: <LineChart className="h-4 w-4" /> },
  bars: { label: 'Bars', icon: <BarChart3 className="h-4 w-4" /> },
  hbars: { label: 'Ranked bars', icon: <BarChartHorizontal className="h-4 w-4" /> },
  vbars: { label: 'Vertical bars', icon: <BarChart3 className="h-4 w-4" /> },
  histogram: { label: 'Histogram', icon: <Activity className="h-4 w-4" /> },
  donut: { label: 'Pie / donut', icon: <PieChartIcon className="h-4 w-4" /> },
  buckets: { label: 'Buckets', icon: <BarChart3 className="h-4 w-4" /> },
};

function ChartFormatPicker({ formats, value, onChange }: { formats: ChartFormat[]; value: ChartFormat; onChange: (f: ChartFormat) => void }) {
  return (
    <div role="group" aria-label="Chart format" className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted/50 p-0.5">
      {formats.map((f) => {
        const active = value === f;
        return (
          <button
            key={f}
            type="button"
            onClick={() => onChange(f)}
            title={`${FORMAT_META[f].label} chart`}
            aria-pressed={active}
            aria-label={`${FORMAT_META[f].label} chart`}
            className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition ${
              active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {FORMAT_META[f].icon}
            <span className="hidden sm:inline">{FORMAT_META[f].label}</span>
          </button>
        );
      })}
    </div>
  );
}

function RankingBarChart({ items, colorVar, label, ccy, kind = 'money' }: {
  items: { name: string; value: number }[]; colorVar: string; label: string; ccy: string; kind?: 'money' | 'qty';
}) {
  const config = { value: { label, color: colorVar } } satisfies ChartConfig;
  const data = useMemo(() => items.map((i) => ({ name: trunc(i.name, 26), full: i.name, value: kind === 'money' ? maj(i.value) : i.value })), [items, kind]);
  return (
    <ChartContainer config={config} className="h-[340px] w-full">
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3" />
        <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={kind === 'money' ? axisMoney : fmtInt} />
        <YAxis type="category" dataKey="name" width={150} tickLine={false} axisLine={false} tickFormatter={(v: string) => trunc(v, 20)} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value) => (
          <div className="flex w-full items-center justify-between gap-4">
            <span className="text-muted-foreground">{label}</span>
            <span className="text-foreground font-mono font-medium tabular-nums">
              {kind === 'money' ? `${ccy} ${fmtMaj(Number(value))}` : fmtInt(Number(value))}
            </span>
          </div>
        )} />} />
        <Bar dataKey="value" fill={colorVar} radius={[0, 4, 4, 0]} maxBarSize={22} />
      </BarChart>
    </ChartContainer>
  );
}

function ShareDonut({ items, ccy, valueLabel }: { items: { name: string; value: number }[]; ccy: string; valueLabel: string }) {
  const data = useMemo(() => items.map((i) => ({ ...i, major: maj(i.value) })), [items]);
  const total = data.reduce((s, d) => s + d.major, 0);
  return (
    <div className="flex flex-col sm:flex-row items-center gap-4">
      <ChartContainer config={{ value: { label: valueLabel } }} className="h-56 w-56 shrink-0">
        <PieChart>
          <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => (
            <div className="flex w-full items-center justify-between gap-4">
              <span className="text-muted-foreground">{String(name)}</span>
              <span className="text-foreground font-mono font-medium tabular-nums">{ccy} {fmtMaj(Number(value))} · {pct(Number(value), total)}</span>
            </div>
          )} />} />
          <Pie data={data} dataKey="major" nameKey="name" innerRadius={52} outerRadius={82} paddingAngle={2} strokeWidth={2}>
            {data.map((d, i) => <Cell key={d.name} fill={PALETTE[i % PALETTE.length]} />)}
          </Pie>
        </PieChart>
      </ChartContainer>
      <ul className="flex-1 w-full space-y-1.5 min-w-0">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} aria-hidden />
            <span className="truncate flex-1" title={d.name}>{d.name}</span>
            <span className="tabular-nums font-medium">{ccy} {fmtMaj(d.major)}</span>
            <span className="text-muted-foreground text-xs tabular-nums w-12 text-right">{pct(d.major, total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ExpiryBucketChart({ rows, ccy }: { rows: Row[]; ccy: string }) {
  const BUCKETS = [
    { key: '0–7 days', max: 7, color: 'var(--chart-4)' },
    { key: '8–14 days', max: 14, color: 'var(--chart-2)' },
    { key: '15–30 days', max: 30, color: 'var(--chart-5)' },
    { key: '31–60 days', max: 60, color: 'var(--chart-3)' },
    { key: '60+ days', max: Infinity, color: 'var(--chart-1)' },
  ];
  const data = useMemo(() => BUCKETS.map((b, i) => {
    const min = i === 0 ? -999999 : BUCKETS[i - 1].max;
    const inBucket = rows.filter((r) => Number(r.daysLeft ?? 0) > min && Number(r.daysLeft ?? 0) <= b.max);
    return { name: b.key, value: maj(inBucket.reduce((s, r) => s + Number(r.value ?? 0), 0)), batches: inBucket.length, color: b.color };
  }), [rows]);
  const config = { value: { label: 'Value at risk', color: 'var(--chart-4)' } } satisfies ChartConfig;
  return (
    <ChartContainer config={config} className="h-64 w-full">
      <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={axisMoney} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value, _name, item) => (
          <div className="flex w-full items-center justify-between gap-4">
            <span className="text-muted-foreground">{item?.payload?.name} · {item?.payload?.batches} batch{(item?.payload?.batches ?? 0) === 1 ? '' : 'es'}</span>
            <span className="text-foreground font-mono font-medium tabular-nums">{ccy} {fmtMaj(Number(value))}</span>
          </div>
        )} />} />
        <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={56}>
          {data.map((d) => <Cell key={d.name} fill={d.color} />)}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

// ============================== KPIs, charts and insights per report ==============================

function reportKpis(data: ReportData, ccy: string): { title: string; value: React.ReactNode; sub?: string; tone: any; icon: React.ReactNode }[] {
  const t = data.totals ?? {};
  const rows = data.rows;
  const n = (k: string) => Number(t[k] ?? 0);
  const ch = (data.meta?.channel ?? 'physical') as Channel;
  switch (data.type) {
    case 'sales_summary': {
      if (ch === 'online') {
        const best = rows.reduce((a, b) => (Number(b.net ?? 0) > Number(a.net ?? 0) ? b : a), rows[0] ?? {});
        const f = (data.meta?.fulfilment ?? {}) as Record<string, number>;
        return [
          { title: 'Net Payable', value: <Money minor={n('net')} />, sub: `${fmtInt(n('orders'))} orders placed`, tone: 'green', icon: <ShoppingBag className="h-4 w-4" /> },
          { title: 'Orders', value: fmtInt(n('orders')), sub: `${fmtInt(f.PICKUP ?? 0)} pickup · ${fmtInt(f.DELIVERY ?? 0)} delivery`, tone: 'navy', icon: <ShoppingCart className="h-4 w-4" /> },
          { title: 'Avg Order', value: <Money minor={n('orders') > 0 ? Math.round(n('net') / n('orders')) : 0} />, tone: 'gold', icon: <Receipt className="h-4 w-4" /> },
          { title: 'Best Day', value: <Money minor={Number(best?.net ?? 0)} />, sub: best?.date ? String(best.date).slice(0, 10) : '—', tone: 'teal', icon: <CalendarRange className="h-4 w-4" /> },
          { title: 'Savings Given', value: <Money minor={n('discounts') + n('promoSavings')} />, sub: `coupons ${formatMoney(n('discounts'))} · promos ${formatMoney(n('promoSavings'))}`, tone: 'rose', icon: <Tags className="h-4 w-4" /> },
        ];
      }
      if (ch === 'all') {
        const c = (data.meta?.channels ?? {}) as { physical?: { net: number; transactions: number }; online?: { net: number; orders: number } };
        const best = rows.reduce((a, b) => (Number(b.net ?? 0) > Number(a.net ?? 0) ? b : a), rows[0] ?? {});
        return [
          { title: 'Combined Net', value: <Money minor={n('net')} />, sub: `in-store + online`, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
          { title: 'In-store Net', value: <Money minor={n('inStoreNet')} />, sub: `${fmtInt(c.physical?.transactions ?? n('inStoreTx'))} transactions`, tone: 'navy', icon: <Store className="h-4 w-4" /> },
          { title: 'Online Net', value: <Money minor={n('onlineNet')} />, sub: `${fmtInt(c.online?.orders ?? n('onlineOrders'))} orders`, tone: 'sky', icon: <ShoppingBag className="h-4 w-4" /> },
          { title: 'Discounts Given', value: <Money minor={n('discounts')} />, sub: 'both channels', tone: 'gold', icon: <Tags className="h-4 w-4" /> },
          { title: 'Best Day', value: <Money minor={Number(best?.net ?? 0)} />, sub: best?.date ? String(best.date).slice(0, 10) : '—', tone: 'teal', icon: <CalendarRange className="h-4 w-4" /> },
        ];
      }
      const tx = n('transactions');
      const best = rows.reduce((a, b) => (Number(b.net ?? 0) > Number(a.net ?? 0) ? b : a), rows[0] ?? {});
      return [
        { title: 'Net Sales', value: <Money minor={n('net')} />, sub: `${fmtInt(tx)} transactions`, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
        { title: 'Gross Sales', value: <Money minor={n('gross')} />, sub: `returns ${formatMoney(n('returns'))}`, tone: 'navy', icon: <Receipt className="h-4 w-4" /> },
        { title: 'Avg Basket', value: <Money minor={tx > 0 ? Math.round(n('net') / tx) : 0} />, sub: 'per transaction', tone: 'gold', icon: <ShoppingCart className="h-4 w-4" /> },
        { title: 'Best Day', value: <Money minor={Number(best?.net ?? 0)} />, sub: best?.date ? String(best.date).slice(0, 10) : '—', tone: 'teal', icon: <CalendarRange className="h-4 w-4" /> },
        { title: 'Tax Collected', value: <Money minor={n('tax')} />, sub: `${n('returnsCount')} refunds`, tone: 'rose', icon: <Landmark className="h-4 w-4" /> },
      ];
    }
    case 'sales_by_product': {
      const top = rows[0];
      const base = [
        { title: 'Products Sold', value: fmtInt(Number(data.meta?.total ?? rows.length)), sub: 'distinct SKUs', tone: 'navy', icon: <Package className="h-4 w-4" /> },
        { title: 'Units Sold', value: fmtInt(n('qtySold')), tone: 'gold', icon: <Boxes className="h-4 w-4" /> },
        { title: 'Product Revenue', value: <Money minor={n('revenue')} />, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
      ];
      if (ch === 'all') {
        base.push({ title: 'In-store Revenue', value: <Money minor={n('inStoreRevenue')} />, tone: 'sky', icon: <Store className="h-4 w-4" /> } as any);
        base.push({ title: 'Online Revenue', value: <Money minor={n('onlineRevenue')} />, tone: 'teal', icon: <ShoppingBag className="h-4 w-4" /> } as any);
      }
      if (top && base.length < 5) {
        base.push({ title: 'Top Product', value: <span className="text-base">{trunc(String(top.name), 20)}</span>, sub: `${ccy} ${fmtMaj(maj(top.revenue as number))} · ${fmtInt(Number(top.qtySold ?? 0))} units`, tone: 'sky', icon: <Package className="h-4 w-4" /> } as any);
      }
      return base as { title: string; value: React.ReactNode; sub?: string; tone: any; icon: React.ReactNode }[];
    }
    case 'sales_by_category': {
      const top = rows[0];
      const base = [
        { title: 'Categories', value: fmtInt(rows.length), sub: 'with sales', tone: 'navy', icon: <Tags className="h-4 w-4" /> },
        { title: 'Units Sold', value: fmtInt(n('qty')), tone: 'gold', icon: <Boxes className="h-4 w-4" /> },
        { title: 'Revenue', value: <Money minor={n('revenue')} />, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
      ];
      if (ch === 'all') {
        base.push({ title: 'In-store Revenue', value: <Money minor={n('inStoreRevenue')} />, tone: 'sky', icon: <Store className="h-4 w-4" /> } as any);
        base.push({ title: 'Online Revenue', value: <Money minor={n('onlineRevenue')} />, tone: 'teal', icon: <ShoppingBag className="h-4 w-4" /> } as any);
      }
      if (top && base.length < 5) {
        base.push({ title: 'Top Category', value: <span className="text-base">{trunc(String(top.category), 18)}</span>, sub: `${pct(maj(top.revenue as number), maj(n('revenue')))} of revenue`, tone: 'sky', icon: <Tags className="h-4 w-4" /> } as any);
      }
      return base as { title: string; value: React.ReactNode; sub?: string; tone: any; icon: React.ReactNode }[];
    }
    case 'sales_by_cashier': {
      const tx = n('transactions');
      const top = rows[0];
      return [
        { title: 'Cashiers Selling', value: fmtInt(rows.length), tone: 'navy', icon: <Users className="h-4 w-4" /> },
        { title: 'Transactions', value: fmtInt(tx), tone: 'gold', icon: <Receipt className="h-4 w-4" /> },
        { title: 'Revenue', value: <Money minor={n('revenue')} />, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
        { title: 'Avg Basket', value: <Money minor={tx > 0 ? Math.round(n('revenue') / tx) : 0} />, tone: 'teal', icon: <ShoppingCart className="h-4 w-4" /> },
        ...(top ? [{ title: 'Top Cashier', value: <span className="text-base">{trunc(String(top.cashier), 18)}</span>, sub: `${ccy} ${fmtMaj(maj(top.revenue as number))}`, tone: 'sky', icon: <Users className="h-4 w-4" /> }] : []),
      ];
    }
    case 'sales_by_payment': {
      const top = rows[0];
      const base = [
        { title: ch === 'online' ? 'Payment Choices' : 'Payment Methods', value: fmtInt(rows.length), sub: 'used in period', tone: 'navy', icon: <Wallet className="h-4 w-4" /> },
        { title: ch === 'online' ? 'Orders' : 'Payments', value: fmtInt(n('transactions')), tone: 'gold', icon: <Receipt className="h-4 w-4" /> },
        { title: ch === 'online' ? 'Payable Amount' : 'Amount Taken', value: <Money minor={n('amount')} />, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
      ];
      if (ch === 'online') {
        base.push({ title: 'Not yet Paid', value: fmtInt(n('pendingVerification')), sub: `paid ${fmtInt(n('paid'))}`, tone: 'rose', icon: <Wallet className="h-4 w-4" /> } as any);
      }
      if (top && base.length < 5) {
        base.push({ title: 'Top Method', value: <span className="text-base">{String(top.method)}</span>, sub: `${pct(maj(top.amount as number), maj(n('amount')))} of takings`, tone: 'sky', icon: <Wallet className="h-4 w-4" /> } as any);
      }
      return base as { title: string; value: React.ReactNode; sub?: string; tone: any; icon: React.ReactNode }[];
    }
    case 'inventory_valuation': {
      const top = rows[0];
      const total = Number(data.meta?.grandTotalValue ?? n('value'));
      return [
        { title: 'Stock Value (cost)', value: <Money minor={total} />, sub: 'all products', tone: 'green', icon: <Boxes className="h-4 w-4" /> },
        { title: 'Units on Hand', value: fmtInt(Number(data.meta?.grandTotalUnits ?? n('onHand'))), tone: 'navy', icon: <Package className="h-4 w-4" /> },
        ...(top ? [{ title: 'Highest Value Product', value: <span className="text-base">{trunc(String(top.name), 18)}</span>, sub: `${ccy} ${fmtMaj(maj(top.value as number))} · ${pct(maj(top.value as number), maj(total))} of value`, tone: 'gold', icon: <Package className="h-4 w-4" /> }] : []),
        { title: 'Products Tracked', value: fmtInt(rows.length), sub: 'top 100 shown', tone: 'teal', icon: <Tags className="h-4 w-4" /> },
      ];
    }
    case 'expiring': {
      const urgent = rows.filter((r) => Number(r.daysLeft ?? 999) <= 7);
      return [
        { title: 'Batches Expiring', value: fmtInt(rows.length), sub: `within ${data.meta?.days ?? 30} days`, tone: 'navy', icon: <CalendarRange className="h-4 w-4" /> },
        { title: 'Urgent (≤ 7 days)', value: fmtInt(urgent.length), sub: `${ccy} ${fmtMaj(maj(urgent.reduce((s, r) => s + Number(r.value ?? 0), 0)))} at risk`, tone: 'rose', icon: <Lightbulb className="h-4 w-4" /> },
        { title: 'Units at Risk', value: fmtInt(n('qtyRemaining')), tone: 'gold', icon: <Boxes className="h-4 w-4" /> },
        { title: 'Value at Risk', value: <Money minor={n('value')} />, sub: 'at cost', tone: 'violet', icon: <Wallet className="h-4 w-4" /> },
      ];
    }
    case 'slow_moving': {
      const last = rows.filter((r) => r.lastSaleAt).map((r) => new Date(String(r.lastSaleAt)).getTime());
      const oldest = last.length ? Math.max(...last) : null;
      return [
        { title: 'Slow-moving Products', value: fmtInt(rows.length), sub: `no sales in ${data.meta?.days ?? 60} days`, tone: 'navy', icon: <Package className="h-4 w-4" /> },
        { title: 'Units Tied Up', value: fmtInt(n('onHand')), tone: 'gold', icon: <Boxes className="h-4 w-4" /> },
        { title: 'Never Sold', value: fmtInt(rows.length - last.length), sub: 'no sale history', tone: 'rose', icon: <Lightbulb className="h-4 w-4" /> },
        { title: 'Oldest Last Sale', value: oldest ? new Date(oldest).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—', tone: 'teal', icon: <CalendarRange className="h-4 w-4" /> },
      ];
    }
    case 'customer_analytics': {
      // ALL channels: the summary splits per channel — show the comparison.
      if (ch === 'all') {
        const s = (data.meta?.summary ?? {}) as Record<string, Record<string, number>>;
        const p = s.physical ?? {}, o = s.online ?? {};
        return [
          { title: 'In-store Buyers', value: fmtInt(p.customersWithPurchases ?? 0), sub: `${ccy} ${fmtMaj(maj(p.totalSpend ?? 0))} total`, tone: 'navy', icon: <Store className="h-4 w-4" /> },
          { title: 'Online Buyers', value: fmtInt(o.customersWithPurchases ?? 0), sub: `${ccy} ${fmtMaj(maj(o.totalSpend ?? 0))} total`, tone: 'sky', icon: <ShoppingBag className="h-4 w-4" /> },
          { title: 'Repeat (both)', value: fmtInt((p.repeatCustomers ?? 0) + (o.repeatCustomers ?? 0)), sub: `in-store ${fmtInt(p.repeatCustomers ?? 0)} · online ${fmtInt(o.repeatCustomers ?? 0)}`, tone: 'green', icon: <Repeat2 className="h-4 w-4" /> },
          { title: 'New Customers', value: fmtInt((p.newCustomers ?? 0) + (o.newCustomers ?? 0)), sub: 'both registers', tone: 'gold', icon: <Users className="h-4 w-4" /> },
          { title: 'Avg Spend (in-store / online)', value: <span className="text-base">{ccy} {fmtMaj(maj(p.avgSpendPerCustomer ?? 0))} / {fmtMaj(maj(o.avgSpendPerCustomer ?? 0))}</span>, tone: 'teal', icon: <Wallet className="h-4 w-4" /> },
        ];
      }
      const s = (data.meta?.summary ?? {}) as Record<string, number>;
      return [
        { title: 'Buying Customers', value: fmtInt(s.customersWithPurchases ?? 0), tone: 'navy', icon: <Users className="h-4 w-4" /> },
        { title: 'Repeat (2+ purchases)', value: fmtInt(s.repeatCustomers ?? 0), sub: pct(s.repeatCustomers ?? 0, s.customersWithPurchases ?? 0), tone: 'green', icon: <Repeat2 className="h-4 w-4" /> },
        { title: 'New Customers', value: fmtInt(s.newCustomers ?? 0), sub: `${fmtInt(s.totalCustomers ?? 0)} total`, tone: 'gold', icon: <Users className="h-4 w-4" /> },
        { title: 'Avg Spend / Customer', value: <Money minor={s.avgSpendPerCustomer ?? 0} />, tone: 'teal', icon: <Wallet className="h-4 w-4" /> },
        { title: 'Total Spend', value: <Money minor={s.totalSpend ?? 0} />, tone: 'sky', icon: <TrendingUp className="h-4 w-4" /> },
      ];
    }
    default: return [];
  }
}

function reportInsights(data: ReportData, ccy: string): string[] {
  const t = data.totals ?? {};
  const rows = data.rows;
  const n = (k: string) => Number(t[k] ?? 0);
  const ch = (data.meta?.channel ?? 'physical') as Channel;
  switch (data.type) {
    case 'sales_summary': {
      if (ch === 'online') {
        const dayCount = rows.length || 1;
        const best = rows.reduce((a, b) => (Number(b.net ?? 0) > Number(a.net ?? 0) ? b : a), rows[0] ?? {});
        const out = [
          `Average ${ccy} ${fmtMaj(maj(n('net')) / dayCount)} net payable per trading day`,
        ];
        if (best?.date) out.push(`Best day ${String(best.date).slice(0, 10)} — ${ccy} ${fmtMaj(maj(best.net as number))}`);
        const savings = n('discounts') + n('promoSavings');
        if (savings > 0) out.push(`Coupons + promotions saved customers ${formatMoney(savings)}`);
        if (n('deliveryFees') > 0) out.push(`Delivery fees collected: ${formatMoney(n('deliveryFees'))}`);
        return out;
      }
      if (ch === 'all') {
        const c = (data.meta?.channels ?? {}) as { physical?: { net: number; transactions: number }; online?: { net: number; orders: number } };
        const physNet = c.physical?.net ?? n('inStoreNet');
        const onlNet = c.online?.net ?? n('onlineNet');
        const out: string[] = [];
        const combined = physNet + onlNet;
        if (combined > 0) out.push(`Online shop earns ${pct(onlNet, combined)} of combined net revenue`);
        out.push(`In-store ${ccy} ${fmtMaj(maj(physNet))} vs online ${ccy} ${fmtMaj(maj(onlNet))} net`);
        const best = rows.reduce((a, b) => (Number(b.net ?? 0) > Number(a.net ?? 0) ? b : a), rows[0] ?? {});
        if (best?.date) out.push(`Best combined day ${String(best.date).slice(0, 10)} — ${ccy} ${fmtMaj(maj(best.net as number))}`);
        const onlineDays = rows.filter((r) => Number(r.onlineOrders ?? 0) > 0).length;
        if (onlineDays > 0) out.push(`${onlineDays} of ${rows.length} trading days took online orders`);
        return out;
      }
      const days = rows.length || 1;
      const best = rows.reduce((a, b) => (Number(b.net ?? 0) > Number(a.net ?? 0) ? b : a), rows[0] ?? {});
      const busiest = rows.reduce((a, b) => (Number(b.transactions ?? 0) > Number(a.transactions ?? 0) ? b : a), rows[0] ?? {});
      const out = [
        `Average ${ccy} ${fmtMaj(maj(n('net')) / days)} net per trading day`,
      ];
      if (best?.date) out.push(`Best day ${String(best.date).slice(0, 10)} — ${ccy} ${fmtMaj(maj(best.net as number))}`);
      if (busiest?.date && busiest.date !== best?.date) out.push(`Busiest day ${String(busiest.date).slice(0, 10)} — ${fmtInt(Number(busiest.transactions ?? 0))} transactions`);
      if (n('gross') > 0) out.push(`Returns ran at ${pct(n('returns'), n('gross'))} of gross sales`);
      if (n('discounts') > 0) out.push(`Discounts given: ${formatMoney(n('discounts'))}`);
      return out;
    }
    case 'sales_by_product': {
      const top = rows[0];
      const out: string[] = [];
      if (top) out.push(`"${trunc(String(top.name), 30)}" leads with ${pct(maj(top.revenue as number), maj(n('revenue')))} of product revenue`);
      const qtyLeader = rows.reduce((a, b) => (Number(b.qtySold ?? 0) > Number(a.qtySold ?? 0) ? b : a), rows[0] ?? {});
      if (qtyLeader && qtyLeader !== top) out.push(`Best seller by units: ${trunc(String(qtyLeader.name), 30)} (${fmtInt(Number(qtyLeader.qtySold ?? 0))} units)`);
      if (n('returnsQty') > 0) out.push(`${fmtInt(n('returnsQty'))} units returned across the catalogue`);
      return out;
    }
    case 'sales_by_category': {
      const top = rows[0];
      const out: string[] = [];
      if (top) out.push(`${trunc(String(top.category), 34)} contributes ${pct(maj(top.revenue as number), maj(n('revenue')))} of revenue`);
      const over10 = rows.filter((r) => maj(r.revenue as number) > maj(n('revenue')) * 0.1).length;
      out.push(`${over10} categor${over10 === 1 ? 'y earns' : 'ies earn'} more than 10% of revenue each`);
      return out;
    }
    case 'sales_by_cashier': {
      const top = rows[0];
      const out: string[] = [];
      if (top) out.push(`${trunc(String(top.cashier), 24)} handles ${pct(maj(top.revenue as number), maj(n('revenue')))} of revenue`);
      if (rows.length > 1) {
        const lo = rows[rows.length - 1];
        out.push(`Avg basket ranges ${ccy} ${fmtMaj(maj(lo.avgBasket as number))} – ${ccy} ${fmtMaj(maj(top.avgBasket as number))}`);
      }
      return out;
    }
    case 'sales_by_payment': {
      const top = rows[0];
      const pending = n('pendingVerification');
      const out: string[] = [];
      if (top) out.push(`${String(top.method)} takes ${pct(maj(top.amount as number), maj(n('amount')))} of takings`);
      if (pending > 0) out.push(`${fmtInt(pending)} payment${pending === 1 ? '' : 's'} pending verification — reconcile against provider statements`);
      return out;
    }
    case 'inventory_valuation': {
      const top10 = rows.slice(0, 10).reduce((s, r) => s + Number(r.value ?? 0), 0);
      const total = Number(data.meta?.grandTotalValue ?? n('value'));
      return [
        `Top 10 products hold ${pct(top10, total)} of total stock value`,
        `Stock valued at cost: ${ccy} ${fmtMaj(maj(total))} across ${fmtInt(Number(data.meta?.grandTotalUnits ?? 0))} units`,
      ];
    }
    case 'expiring': {
      const urgent = rows.filter((r) => Number(r.daysLeft ?? 999) <= 7);
      const out = [`${fmtInt(rows.length)} batch${rows.length === 1 ? '' : 'es'} expiring within ${data.meta?.days ?? 30} days — ${ccy} ${fmtMaj(maj(n('value')))} at cost`];
      if (urgent.length) out.push(`${urgent.length} batch${urgent.length === 1 ? '' : 'es'} expire within 7 days — discount or return to supplier now`);
      return out;
    }
    case 'slow_moving': {
      const never = rows.filter((r) => !r.lastSaleAt).length;
      const out = [`${fmtInt(n('onHand'))} units of capital sitting in slow movers`];
      if (never > 0) out.push(`${never} product${never === 1 ? ' has' : 's have'} never been sold — review pricing or range`);
      return out;
    }
    case 'customer_analytics': {
      const s = (data.meta?.summary ?? {}) as Record<string, number>;
      const top = rows[0];
      const out = [`${pct(s.repeatCustomers ?? 0, s.customersWithPurchases ?? 0)} of buying customers came back 2+ times`];
      if (top) out.push(`Top customer ${trunc(String(top.name), 24)} spent ${ccy} ${fmtMaj(maj(top.spend as number))}`);
      return out;
    }
    default: return [];
  }
}

/** Formats offered per report type (Task 58 — user-switchable chart views).
 *  The active format falls back to the first available when the report or
 *  channel changes (ReportCharts guards with formats.includes). */
function chartFormats(data: ReportData): ChartFormat[] {
  switch (data.type) {
    case 'sales_summary': return ['trend', 'bars', 'histogram'];
    case 'sales_by_payment': return ['donut', 'hbars', 'vbars', 'histogram'];
    case 'expiring': return ['buckets', 'donut'];
    default: return ['hbars', 'vbars', 'donut', 'histogram'];
  }
}

/** The chart section for the current report type + channel + chosen format. */
function ReportCharts({ data, ccy, format, onFormatChange }: { data: ReportData; ccy: string; format: ChartFormat; onFormatChange: (f: ChartFormat) => void }) {
  const rows = data.rows;
  const ch = (data.meta?.channel ?? 'physical') as Channel;
  const formats = chartFormats(data);
  const active = formats.includes(format) ? format : formats[0];

  const picker = (
    <ChartFormatPicker formats={formats} value={active} onChange={onFormatChange} />
  );

  // ---- Summary variants -----------------------------------------------------
  if (data.type === 'sales_summary') {
    const splitChannels = (data.meta?.channels ?? {}) as { physical?: { net: number; transactions: number }; online?: { net: number; orders: number } };
    return (
      <div>
        {ch === 'all' ? (
          <div className="mb-5 grid grid-cols-1 gap-4 rounded-xl border bg-muted/30 p-3 sm:grid-cols-2">
            <SplitDonut
              items={[
                { name: 'In-store (POS)', value: splitChannels.physical?.net ?? 0, sub: `${fmtInt(splitChannels.physical?.transactions ?? 0)} tx` },
                { name: 'Online shop', value: splitChannels.online?.net ?? 0, sub: `${fmtInt(splitChannels.online?.orders ?? 0)} orders` },
              ]}
              ccy={ccy}
              valueLabel="Net revenue"
              compactLabel="Channel split — net revenue"
            />
            <FulfilmentMini meta={data.meta} ccy={ccy} />
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {ch === 'online' ? 'Online orders + payable per day' : ch === 'all' ? 'Net per day by channel' : 'Sales trend'}
          </p>
          {picker}
        </div>
        {active === 'trend' ? (
          ch === 'online' ? <OnlineTrendChart rows={rows} ccy={ccy} /> : ch === 'all' ? <ChannelTrendChart rows={rows} ccy={ccy} /> : <TrendChart rows={rows} ccy={ccy} />
        ) : active === 'bars' ? (
          <VBarsChart
            items={rows.map((r) => ({ name: String(r.date).slice(5), value: Number(r.net ?? 0) }))}
            colorVar={ch === 'online' ? 'var(--chart-1)' : 'var(--chart-2)'}
            label={ch === 'all' ? 'Combined net' : 'Net'}
            ccy={ccy}
          />
        ) : (
          <HistogramChart items={rows.map((r) => ({ name: String(r.date), value: Number(r.net ?? 0) }))} ccy={ccy} label={ch === 'all' ? 'Combined net' : 'Net payable'} />
        )}
      </div>
    );
  }

  // ---- Ranking-style reports -------------------------------------------------
  const rankingKey = (r: Row): { name: string; value: number } => {
    switch (data.type) {
      case 'sales_by_product': return { name: String(r.name), value: Number(r.revenue ?? 0) };
      case 'sales_by_category': return { name: String(r.category), value: Number(r.revenue ?? 0) };
      case 'sales_by_cashier': return { name: String(r.cashier), value: Number(r.revenue ?? 0) };
      case 'inventory_valuation': return { name: String(r.name), value: Number(r.value ?? 0) };
      case 'slow_moving': return { name: String(r.name), value: Number(r.onHand ?? 0) };
      case 'customer_analytics': return { name: String(r.name), value: Number(r.spend ?? 0) };
      case 'sales_by_payment': return {
        name: r.channel ? `${String(r.method)} (${String(r.channel)})` : String(r.method),
        value: Number(r.amount ?? 0),
      };
      default: return { name: String(r.name ?? '—'), value: 0 };
    }
  };
  const kind = data.type === 'slow_moving' ? 'qty' as const : 'money' as const;
  const items = rows.slice(0, 10).map(rankingKey);

  const headerLabel =
    data.type === 'sales_by_product' ? 'Top 10 products by revenue' :
    data.type === 'sales_by_category' ? 'Revenue share by category' :
    data.type === 'sales_by_cashier' ? 'Revenue by cashier' :
    data.type === 'sales_by_payment' ? 'Takings by payment method' :
    data.type === 'inventory_valuation' ? 'Top 10 products by stock value' :
    data.type === 'slow_moving' ? 'Top 10 slow movers by units held' :
    data.type === 'customer_analytics' ? 'Top 10 customers by spend' : 'Chart';

  return (
    <div>
      {data.type === 'sales_by_payment' && ch === 'online' ? (
        <div className="mb-5">
          <FulfilmentMini meta={data.meta} ccy={ccy} />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{headerLabel}</p>
        {picker}
      </div>
      {data.type === 'expiring' && active === 'buckets' ? (
        <ExpiryBucketChart rows={rows} ccy={ccy} />
      ) : active === 'hbars' ? (
        <RankingBarChart items={items} colorVar={data.type === 'sales_by_cashier' ? 'var(--chart-2)' : data.type === 'customer_analytics' ? 'var(--chart-3)' : 'var(--chart-1)'} label={data.type === 'slow_moving' ? 'Units on hand' : data.type === 'sales_by_payment' ? 'Amount' : data.type === 'inventory_valuation' ? 'Stock value (cost)' : 'Revenue'} ccy={ccy} kind={kind} />
      ) : active === 'vbars' ? (
        <VBarsChart items={items} colorVar="var(--chart-1)" label={data.type === 'slow_moving' ? 'Units on hand' : data.type === 'sales_by_payment' ? 'Amount' : 'Revenue'} ccy={ccy} kind={kind} />
      ) : active === 'donut' ? (
        <ShareDonut items={items.slice(0, 6)} ccy={ccy} valueLabel={data.type === 'sales_by_payment' ? 'Amount' : data.type === 'slow_moving' ? 'Units' : 'Revenue'} />
      ) : (
        <HistogramChart items={items} ccy={ccy} label={data.type === 'slow_moving' ? 'Units on hand' : data.type === 'sales_by_payment' ? 'Amount' : 'Revenue'} kind={kind} />
      )}
    </div>
  );
}

/** The online channel's fulfilment split (PICKUP vs DELIVERY) — small card. */
function FulfilmentMini({ meta, ccy }: { meta: Record<string, any>; ccy: string }) {
  const f = (meta?.fulfilment ?? {}) as Record<string, number>;
  const pickup = f.PICKUP ?? 0;
  const delivery = f.DELIVERY ?? 0;
  if (pickup + delivery === 0) return null;
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border bg-muted/20 p-3">
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Online fulfilment split</p>
        <div className="flex items-center gap-2 text-sm">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-[var(--chart-1)]" aria-hidden />
          <span className="truncate">Pickup in shop</span>
          <span className="ml-auto shrink-0 font-medium tabular-nums">{fmtInt(pickup)} · {pct(pickup, pickup + delivery)}</span>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-[var(--chart-3)]" aria-hidden />
          <span className="truncate">Delivery</span>
          <span className="ml-auto shrink-0 font-medium tabular-nums">{fmtInt(delivery)} · {pct(delivery, pickup + delivery)}</span>
        </div>
        <p className="text-[11px] text-muted-foreground">Cancelled orders are never counted ({ccy} figures in the table above).</p>
      </div>
    </div>
  );
}

// ============================== Branded PDF export ==============================

async function exportPdf(data: ReportData, opts: { orgName: string; ccy: string; rangeLabel: string; filename: string }) {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const landscape = data.columns.length > 6;
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();

  // Brand band (page 1).
  doc.setFillColor(15, 29, 58);
  doc.rect(0, 0, W, 72, 'F');
  doc.setFillColor(201, 152, 31);
  doc.rect(0, 70, W, 2.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(opts.orgName, 40, 30);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(227, 195, 92);
  doc.text('Reports & Analytics', 40, 46);
  doc.setTextColor(255, 255, 255);
  doc.text(`Generated ${new Date().toLocaleString('en-GB', { timeZone: 'Africa/Accra' })}`, W - 40, 30, { align: 'right' });
  doc.text('Repent Enterprise POS', W - 40, 46, { align: 'right' });

  doc.setTextColor(15, 29, 58);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(data.title, 40, 96);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90, 98, 116);
  doc.text(`${opts.rangeLabel} · All amounts in ${opts.ccy}`, 40, 112);

  const body = data.rows.map((row) => data.columns.map((c) => cellText(c, row[c.key])));
  const foot: string[][] = [];
  if (data.totals) {
    foot.push(data.columns.map((c, idx) => (idx === 0 ? 'TOTAL' : cellText(c, data.totals![c.key] ?? null))));
  }
  if (data.type === 'inventory_valuation' && typeof data.meta?.grandTotalValue === 'number') {
    foot.push(['GRAND TOTAL (all products)', '', fmtInt(Number(data.meta.grandTotalUnits ?? 0)), '', fmtMaj(maj(Number(data.meta.grandTotalValue)))]);
  }

  autoTable(doc, {
    startY: 126,
    head: [data.columns.map((c) => c.label)],
    body,
    foot: foot.length ? foot : undefined,
    styles: { fontSize: 8, cellPadding: 4, textColor: [31, 41, 55], lineColor: [226, 232, 240], lineWidth: 0.5 },
    headStyles: { fillColor: [21, 42, 76], textColor: 255, fontStyle: 'bold', fontSize: 8 },
    footStyles: { fillColor: [242, 245, 251], textColor: [15, 29, 58], fontStyle: 'bold', fontSize: 8 },
    alternateRowStyles: { fillColor: [247, 250, 253] },
    margin: { left: 40, right: 40, bottom: 44 },
    didDrawPage: () => {
      const H = doc.internal.pageSize.getHeight();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(120, 128, 144);
      doc.text('Developed and Powered by KINGSTECH PLC', 40, H - 22);
    },
  });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    const H = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 128, 144);
    doc.text(`Page ${p} of ${pages}`, W - 40, H - 22, { align: 'right' });
  }
  doc.save(`${opts.filename}.pdf`);
}

// ============================== Module ==============================

const PRESETS: { label: string; days: number }[] = [
  { label: 'Today', days: 0 },
  { label: '7 days', days: 6 },
  { label: '30 days', days: 29 },
  { label: '90 days', days: 89 },
  { label: '1 year', days: 364 },
];

export default function ReportsModule() {
  const { user, branches, org } = useApp();
  const { toast } = useToast();
  const canExport = can(user, 'reports.export');
  const multiBranch = !user?.branchId && branches.length > 1;
  const ccy = org?.currencySymbol ?? 'GH₵';

  const [report, setReport] = useState('sales_summary');
  const [channel, setChannel] = useState<Channel>('all');
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState('all');
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const [chartFormat, setChartFormat] = useState<ChartFormat>('trend');
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  const def = useMemo(() => REPORTS.find((r) => r.key === report)!, [report]);

  useEffect(() => { setPage(1); }, [report, from, to, branchId, days, channel]);

  const run = async (p = 1) => {
    setLoading(true);
    setError(null);
    try {
      const d = await apiGet<ReportData>(`/api/reports${qs({
        type: report,
        ...(def.dates ? { from, to } : {}),
        ...(def.days ? { days } : {}),
        ...(branchId !== 'all' ? { branchId } : {}),
        ...(def.channel ? { channel } : {}),
        page: p, pageSize: 50,
      })}`);
      setData(d);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  // Run automatically on first load and when report type changes.
  useEffect(() => { void run(1); }, [report]);

  const rangeLabel = def.dates
    ? `${from} to ${to}${branchId !== 'all' ? ` · ${branches.find((b) => b.id === branchId)?.name ?? ''}` : ' · All branches'}${def.channel && channel !== 'all' ? (channel === 'online' ? ' · Online shop' : ' · In-store') : ''}`
    : def.days
      ? `Window: ${days} days · Generated ${new Date().toLocaleDateString('en-GB')}`
      : `As at ${new Date().toLocaleDateString('en-GB')}`;

  const exportUrl = (format: string) => {
    const params = new URLSearchParams({ report, format });
    if (def.dates) { params.set('from', from); params.set('to', to); }
    if (def.days) params.set('days', String(days));
    if (branchId !== 'all') {
      params.set('branchId', branchId);
      params.set('branchName', branches.find((b) => b.id === branchId)?.name ?? '');
    }
    if (def.channel && channel !== 'all') params.set('channel', channel);
    return `/api/reports/export?${params.toString()}`;
  };
  const download = (format: string) => { window.location.href = exportUrl(format); };

  const baseName = `repent-${report}${def.dates ? `_${from}_${to}` : ''}`;

  const totalPages = data?.meta?.total ? Math.max(1, Math.ceil(data.meta.total / (data.meta.pageSize ?? 50))) : 1;
  const hasRows = !!data && data.rows.length > 0;
  const kpis = useMemo(() => (data && hasRows ? reportKpis(data, ccy) : []), [data, hasRows, ccy]);
  const insights = useMemo(() => (data && hasRows ? reportInsights(data, ccy) : []), [data, hasRows, ccy]);

  return (
    <div>
      <PageHeader
        title="Reports & Analytics"
        description="Live figures computed from your sales, orders, inventory and customer records — in-store and online."
      />

      {/* Controls */}
      <Card className="mb-4">
        <CardContent className="p-4 space-y-3">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <div className="md:col-span-1">
              <Label htmlFor="report-type" className="text-xs">Report</Label>
              <Select value={report} onValueChange={setReport}>
                <SelectTrigger id="report-type" className="bg-background mt-1.5"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REPORTS.map((r) => <SelectItem key={r.key} value={r.key}>{r.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1.5">{def.description}</p>
            </div>

            {def.dates ? (
              <div>
                <Label className="text-xs flex items-center gap-1"><CalendarRange className="h-3.5 w-3.5" />Date range</Label>
                <div className="flex gap-2 mt-1.5">
                  <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className="bg-background" />
                  <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To date" className="bg-background" />
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {PRESETS.map((p) => (
                    <button
                      key={p.label}
                      onClick={() => { setFrom(isoDaysAgo(p.days)); setTo(new Date().toISOString().slice(0, 10)); }}
                      className="text-[11px] px-2 py-0.5 rounded-full border border-gold-500/40 bg-gold-500/10 text-gold-700 dark:text-gold-300 hover:bg-gold-500/20 transition-colors"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : def.days ? (
              <div>
                <Label htmlFor="days" className="text-xs">Window (days)</Label>
                <Input id="days" type="number" min={1} max={365} value={days}
                  onChange={(e) => setDays(Math.min(365, Math.max(1, parseInt(e.target.value, 10) || 1)))}
                  className="bg-background mt-1.5" />
                <p className="text-xs text-muted-foreground mt-1.5">Look-ahead (expiring) or look-back (slow moving) window.</p>
              </div>
            ) : <div className="hidden md:block" />}

            {/* Task 58 — the CHANNEL filter: online shop vs physical shops. */}
            {def.channel ? (
              <div>
                <Label htmlFor="channel-filter" className="text-xs flex items-center gap-1"><Layers className="h-3.5 w-3.5" />Channel</Label>
                <Select value={channel} onValueChange={(v: Channel) => setChannel(v)}>
                  <SelectTrigger id="channel-filter" className="bg-background mt-1.5"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all"><span className="inline-flex items-center gap-1.5"><Layers className="h-3.5 w-3.5" />All channels</span></SelectItem>
                    <SelectItem value="physical"><span className="inline-flex items-center gap-1.5"><Store className="h-3.5 w-3.5" />In-store (POS)</span></SelectItem>
                    <SelectItem value="online"><span className="inline-flex items-center gap-1.5"><ShoppingBag className="h-3.5 w-3.5" />Online shop</span></SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1.5">Split online shop performance from the physical shops.</p>
              </div>
            ) : <div className="hidden md:block" />}

            {multiBranch ? (
              <div>
                <Label htmlFor="branch-filter" className="text-xs">Branch</Label>
                <Select value={branchId} onValueChange={setBranchId}>
                  <SelectTrigger id="branch-filter" className="bg-background mt-1.5"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All branches</SelectItem>
                    {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            ) : <div className="hidden md:block" />}

            <div className="flex flex-wrap items-end gap-2 min-w-0">
              <Button onClick={() => void run(1)} disabled={loading} className="flex-1">
                <Play className="h-4 w-4 mr-1" />{loading ? 'Running…' : 'Run report'}
              </Button>
              {canExport && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" disabled={loading || !hasRows}>
                      <Download className="h-4 w-4 mr-1" />Export<ChevronDown className="h-3.5 w-3.5 ml-0.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuLabel>Download as…</DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => download('csv')}>
                      <FileSpreadsheet className="h-4 w-4 mr-2 text-emerald-600" />CSV spreadsheet
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => download('xlsx')}>
                      <FileSpreadsheet className="h-4 w-4 mr-2 text-emerald-700" />Excel workbook (.xlsx)
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={pdfBusy} onClick={() => {
                      setPdfBusy(true);
                      const orgName = org?.name ?? 'Repent Enterprise';
                      exportPdf(data!, { orgName, ccy, rangeLabel, filename: baseName })
                        .then(() => toast({ title: 'PDF exported', description: `${data!.title} saved as ${baseName}.pdf` }))
                        .catch((e) => toast({ title: 'PDF export failed', description: (e as Error)?.message ?? 'Please try again.', variant: 'destructive' }))
                        .finally(() => setPdfBusy(false));
                    }}>
                      <FileText className="h-4 w-4 mr-2 text-rose-600" />{pdfBusy ? 'Preparing…' : 'PDF report (branded)'}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => window.print()}>
                      <Printer className="h-4 w-4 mr-2 text-navy-700 dark:text-navy-300" />Print report
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => download('json')}>
                      <Braces className="h-4 w-4 mr-2 text-slate-600" />JSON data
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
          {!user?.branchId && !multiBranch && (
            <p className="text-xs text-muted-foreground">Reports cover all branches of your organization. Online orders count toward their pickup shop; delivery orders span branches and appear in the all-branches view.</p>
          )}
          {user?.branchId && (
            <p className="text-xs text-muted-foreground">
              Reports are scoped to your branch ({branches.find((b) => b.id === user.branchId)?.name ?? 'branch'}).
              Online orders picked up at your branch are included; delivery orders span branches and appear in the all-branches view.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Results */}
      {loading && <Loading rows={8} />}
      {error && !loading && (
        <EmptyState title="Report failed" description={error} action={<Button onClick={() => void run(page)}>Try again</Button>} />
      )}
      {data && !loading && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold flex flex-wrap items-center gap-2">
              <BarChart3 className="h-4 w-4" />{data.title}
              {def.channel && data.meta?.channel === 'online' ? (
                <Badge2 tone="sky"><ShoppingBag className="mr-1 inline h-3 w-3" />Online shop</Badge2>
              ) : def.channel && data.meta?.channel === 'physical' ? (
                <Badge2 tone="slate"><Store className="mr-1 inline h-3 w-3" />In-store</Badge2>
              ) : def.channel ? (
                <Badge2 tone="navy"><Layers className="mr-1 inline h-3 w-3" />In-store + online</Badge2>
              ) : null}
              <Badge2 tone="slate">{data.rows.length} row{data.rows.length === 1 ? '' : 's'}</Badge2>
              {data.type === 'inventory_valuation' && typeof data.meta.grandTotalValue === 'number' && (
                <Badge2 tone="green">all {data.meta.grandTotalUnits?.toLocaleString?.('en-GH') ?? data.meta.grandTotalUnits} units · <Money minor={data.meta.grandTotalValue} /></Badge2>
              )}
            </h2>
            {data.meta?.total ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => { const p = page - 1; setPage(p); void run(p); }}>Previous</Button>
                <span>page {page} / {totalPages}</span>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => { const p = page + 1; setPage(p); void run(p); }}>Next</Button>
              </div>
            ) : null}
          </div>

          {data.rows.length === 0 ? (
            <EmptyState title="No data for this period" description="Try widening the date range or checking a different branch." />
          ) : (
            <>
              {/* KPI cards */}
              {kpis.length > 0 && (
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 stagger">
                  {kpis.map((k) => (
                    <StatCard key={k.title} title={k.title} value={k.value} sub={k.sub} tone={k.tone} icon={k.icon} />
                  ))}
                </div>
              )}

              {/* Chart card — Task 58: the user can switch between chart
                  formats (trend / bars / vertical / histogram / donut); the
                  channel split + fulfilment donuts ride along per channel. */}
              <Card>
                <CardContent className="p-4">
                  <ReportCharts data={data} ccy={ccy} format={chartFormat} onFormatChange={setChartFormat} />
                </CardContent>
              </Card>

              {/* Auto insights */}
              {insights.length > 0 && (
                <Card className="border-gold-500/40 bg-gold-500/5 dark:bg-gold-500/10">
                  <CardContent className="p-4">
                    <div className="flex items-start gap-3">
                      <div className="rounded-lg bg-gold-500/20 p-2 text-gold-600 dark:text-gold-300 shrink-0"><Lightbulb className="h-4 w-4" /></div>
                      <div className="flex flex-wrap gap-2 min-w-0">
                        {insights.map((i, idx) => (
                          <span key={idx} className="text-xs sm:text-[13px] rounded-full border border-gold-500/30 bg-background/80 px-3 py-1.5 font-medium">
                            {i}
                          </span>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Table */}
              <div className="border rounded-xl overflow-auto max-h-[65vh] shadow-sm" style={{ scrollbarWidth: 'thin' }}>
                <table className="w-full text-sm">
                  <thead className="thead-brand sticky top-0 z-10">
                    <tr>
                      {data.columns.map((c) => (
                        <th key={c.key} className={`text-left font-medium px-3 py-2.5 whitespace-nowrap ${c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right' : ''}`}>{c.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row, i) => (
                      <tr key={i} className="tr-hover border-t border-border/60 even:bg-muted/30">
                        {data.columns.map((c) => (
                          <td key={c.key} className={`px-3 py-2.5 ${c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right tabular-nums' : ''}`}>{renderCell(c, row[c.key])}</td>
                        ))}
                      </tr>
                    ))}
                    {data.totals && (
                      <tr className="border-t-2 border-slate-300 bg-muted/50 font-semibold">
                        {data.columns.map((c, idx) => (
                          <td key={c.key} className={`px-3 py-2.5 ${idx === 0 ? '' : c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right tabular-nums' : ''}`}>
                            {idx === 0 ? 'TOTAL' : data.totals && data.totals[c.key] !== undefined && data.totals[c.key] !== null
                              ? renderCell(c, data.totals[c.key])
                              : ''}
                          </td>
                        ))}
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                Figures in {ccy}; money is stored in pesewas and computed server-side.
                {data.type === 'inventory_valuation' && ' Grand total covers every product; the table shows the top 100 by value.'}
              </p>
            </>
          )}
        </div>
      )}

      {/* Hidden print sheet — revealed alone by window.print() via #report-print CSS. */}
      {data && hasRows && (
        <div id="report-print" className="absolute left-[-10000px] top-0 w-[794px] bg-white text-slate-900 p-2" aria-hidden>
          <div className="border-b-4 border-double border-slate-800 pb-2 mb-3">
            <p className="text-lg font-bold">{org?.name ?? 'Repent Enterprise'}</p>
            <p className="text-sm font-semibold">{data.title}</p>
            <p className="text-xs text-slate-600">{rangeLabel} · All amounts in {ccy}</p>
          </div>
          <table className="w-full text-[11px]">
            <thead>
              <tr className="border-b-2 border-slate-800">
                {data.columns.map((c) => (
                  <th key={c.key} className={`px-1.5 py-1.5 font-bold whitespace-nowrap ${c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right' : 'text-left'}`}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, i) => (
                <tr key={i} className="border-b border-slate-200">
                  {data.columns.map((c) => (
                    <td key={c.key} className={`px-1.5 py-1.5 ${c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right tabular-nums' : ''}`}>{cellText(c, row[c.key]) || '—'}</td>
                  ))}
                </tr>
              ))}
              {data.totals && (
                <tr className="border-t-2 border-slate-800 font-bold">
                  {data.columns.map((c, idx) => (
                    <td key={c.key} className={`px-1.5 py-1.5 ${idx === 0 ? '' : c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right tabular-nums' : ''}`}>
                      {idx === 0 ? 'TOTAL' : cellText(c, data.totals![c.key] ?? null)}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
          {data.type === 'inventory_valuation' && typeof data.meta.grandTotalValue === 'number' && (
            <p className="text-[11px] font-bold mt-1.5">
              GRAND TOTAL (all products): {fmtInt(Number(data.meta.grandTotalUnits ?? 0))} units — {ccy} {fmtMaj(maj(Number(data.meta.grandTotalValue)))}
            </p>
          )}
          <p className="text-[10px] text-slate-500 mt-4 pt-2 border-t border-slate-300">
            Generated {formatDate(new Date().toISOString())} by Repent Enterprise POS · Developed and Powered by KINGSTECH PLC
          </p>
        </div>
      )}
    </div>
  );
}
