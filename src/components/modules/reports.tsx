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
} from 'lucide-react';

type Column = { key: string; label: string; kind: string; summarize?: boolean };
type ReportData = {
  type: string; title: string; columns: Column[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, number | null> | null;
  meta: Record<string, any>;
};
type Row = Record<string, string | number | null>;

const REPORTS: { key: string; label: string; dates: boolean; days?: number; description: string }[] = [
  { key: 'sales_summary', label: 'Sales Summary', dates: true, description: 'Daily transactions, gross sales, discounts, returns, net and tax.' },
  { key: 'sales_by_product', label: 'Sales by Product', dates: true, description: 'Top products by quantity and revenue in the period.' },
  { key: 'sales_by_category', label: 'Sales by Category', dates: true, description: 'Revenue split across the category tree.' },
  { key: 'sales_by_cashier', label: 'Sales by Cashier', dates: true, description: 'Transactions and revenue per staff member.' },
  { key: 'sales_by_payment', label: 'Payments Mix', dates: true, description: 'Totals per payment method with pending verification counts.' },
  { key: 'inventory_valuation', label: 'Inventory Valuation', dates: false, description: 'Stock on hand valued at cost, top 100 by value.' },
  { key: 'expiring', label: 'Expiring Stock', dates: false, days: 30, description: 'Batches expiring within N days, valued at cost.' },
  { key: 'slow_moving', label: 'Slow Moving', dates: false, days: 60, description: 'Products in stock with zero sales in N days.' },
  { key: 'customer_analytics', label: 'Customer Analytics', dates: true, description: 'Repeat and new customers, average spend, top customers.' },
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
  switch (data.type) {
    case 'sales_summary': {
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
      return [
        { title: 'Products Sold', value: fmtInt(Number(data.meta?.total ?? rows.length)), sub: 'distinct SKUs', tone: 'navy', icon: <Package className="h-4 w-4" /> },
        { title: 'Units Sold', value: fmtInt(n('qtySold')), sub: `+${fmtInt(n('returnsQty'))} returned`, tone: 'gold', icon: <Boxes className="h-4 w-4" /> },
        { title: 'Product Revenue', value: <Money minor={n('revenue')} />, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
        ...(top ? [{ title: 'Top Product', value: <span className="text-base">{trunc(String(top.name), 20)}</span>, sub: `${ccy} ${fmtMaj(maj(top.revenue as number))} · ${fmtInt(Number(top.qtySold ?? 0))} units`, tone: 'sky', icon: <Package className="h-4 w-4" /> }] : []),
      ];
    }
    case 'sales_by_category': {
      const top = rows[0];
      return [
        { title: 'Categories', value: fmtInt(rows.length), sub: 'with sales', tone: 'navy', icon: <Tags className="h-4 w-4" /> },
        { title: 'Units Sold', value: fmtInt(n('qty')), tone: 'gold', icon: <Boxes className="h-4 w-4" /> },
        { title: 'Revenue', value: <Money minor={n('revenue')} />, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
        ...(top ? [{ title: 'Top Category', value: <span className="text-base">{trunc(String(top.category), 18)}</span>, sub: `${pct(maj(top.revenue as number), maj(n('revenue')))} of revenue`, tone: 'sky', icon: <Tags className="h-4 w-4" /> }] : []),
      ];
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
      return [
        { title: 'Payment Methods', value: fmtInt(rows.length), sub: 'used in period', tone: 'navy', icon: <Wallet className="h-4 w-4" /> },
        { title: 'Payments', value: fmtInt(n('transactions')), tone: 'gold', icon: <Receipt className="h-4 w-4" /> },
        { title: 'Amount Taken', value: <Money minor={n('amount')} />, tone: 'green', icon: <TrendingUp className="h-4 w-4" /> },
        ...(top ? [{ title: 'Top Method', value: <span className="text-base">{String(top.method)}</span>, sub: `${pct(maj(top.amount as number), maj(n('amount')))} of takings`, tone: 'sky', icon: <Wallet className="h-4 w-4" /> }] : []),
      ];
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
  switch (data.type) {
    case 'sales_summary': {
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

/** The chart section for the current report type. */
function ReportCharts({ data, ccy }: { data: ReportData; ccy: string }) {
  const rows = data.rows;
  switch (data.type) {
    case 'sales_summary':
      return <TrendChart rows={rows} ccy={ccy} />;
    case 'sales_by_product':
      return <RankingBarChart items={rows.slice(0, 10).map((r) => ({ name: String(r.name), value: Number(r.revenue ?? 0) }))} colorVar="var(--chart-1)" label="Revenue" ccy={ccy} />;
    case 'sales_by_category':
      return <ShareDonut items={rows.slice(0, 6).map((r) => ({ name: String(r.category), value: Number(r.revenue ?? 0) }))} ccy={ccy} valueLabel="Revenue" />;
    case 'sales_by_cashier':
      return <RankingBarChart items={rows.slice(0, 10).map((r) => ({ name: String(r.cashier), value: Number(r.revenue ?? 0) }))} colorVar="var(--chart-2)" label="Revenue" ccy={ccy} />;
    case 'sales_by_payment':
      return <ShareDonut items={rows.map((r) => ({ name: String(r.method), value: Number(r.amount ?? 0) }))} ccy={ccy} valueLabel="Amount" />;
    case 'inventory_valuation':
      return <RankingBarChart items={rows.slice(0, 10).map((r) => ({ name: String(r.name), value: Number(r.value ?? 0) }))} colorVar="var(--chart-1)" label="Stock value (cost)" ccy={ccy} />;
    case 'expiring':
      return <ExpiryBucketChart rows={rows} ccy={ccy} />;
    case 'slow_moving':
      return <RankingBarChart items={rows.slice(0, 10).map((r) => ({ name: String(r.name), value: Number(r.onHand ?? 0) }))} colorVar="var(--chart-2)" label="Units on hand" ccy={ccy} kind="qty" />;
    case 'customer_analytics':
      return <RankingBarChart items={rows.slice(0, 10).map((r) => ({ name: String(r.name), value: Number(r.spend ?? 0) }))} colorVar="var(--chart-3)" label="Total spend" ccy={ccy} />;
    default:
      return null;
  }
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
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState('all');
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  const def = useMemo(() => REPORTS.find((r) => r.key === report)!, [report]);

  useEffect(() => { setPage(1); }, [report, from, to, branchId, days]);

  const run = async (p = 1) => {
    setLoading(true);
    setError(null);
    try {
      const d = await apiGet<ReportData>(`/api/reports${qs({
        type: report,
        ...(def.dates ? { from, to } : {}),
        ...(def.days ? { days } : {}),
        ...(branchId !== 'all' ? { branchId } : {}),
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
    ? `${from} to ${to}${branchId !== 'all' ? ` · ${branches.find((b) => b.id === branchId)?.name ?? ''}` : ' · All branches'}`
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
        description="Live figures computed from your sales, inventory and customer records."
      />

      {/* Controls */}
      <Card className="mb-4">
        <CardContent className="p-4 space-y-3">
          <div className="grid gap-3 md:grid-cols-4">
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

            <div className="flex items-end gap-2">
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
            <p className="text-xs text-muted-foreground">Reports cover all branches of your organization.</p>
          )}
          {user?.branchId && (
            <p className="text-xs text-muted-foreground">
              Reports are scoped to your branch ({branches.find((b) => b.id === user.branchId)?.name ?? 'branch'}).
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
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <BarChart3 className="h-4 w-4" />{data.title}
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

              {/* Chart card */}
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                    {data.type === 'sales_summary' && 'Sales trend'}
                    {data.type === 'sales_by_product' && 'Top 10 products by revenue'}
                    {data.type === 'sales_by_category' && 'Revenue share by category'}
                    {data.type === 'sales_by_cashier' && 'Revenue by cashier'}
                    {data.type === 'sales_by_payment' && 'Takings by payment method'}
                    {data.type === 'inventory_valuation' && 'Top 10 products by stock value'}
                    {data.type === 'expiring' && 'Value at risk by expiry window'}
                    {data.type === 'slow_moving' && 'Top 10 slow movers by units held'}
                    {data.type === 'customer_analytics' && 'Top 10 customers by spend'}
                  </p>
                  <ReportCharts data={data} ccy={ccy} />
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
