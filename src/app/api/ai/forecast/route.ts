// Repent Enterprise — AI Forecasting & Insights engine.
// GET (default): a DETERMINISTIC statistical forecast computed from live sales —
//   90-day daily history, weekday seasonality, linear-regression trend, 30-day
//   projection with confidence bands, product demand cover, category mix.
// GET ?part=narrative: an AI-generated executive analysis of those SAME numbers
//   (markdown). Statistics are always computed server-side from real data; the
//   model only narrates them — it never invents figures.
// Branch-restricted users get a forecast scoped to their own branch.
// Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { route, resolveBranchScope, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { aiChatComplete, aiProviderConfigured } from '@/lib/zai';
import { getChatModel } from '@/lib/ai/models';

const n = (v: unknown) => Number(v ?? 0);
const ghs = (minor: number) => (minor / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DAY = 86400000;
const daysAgo = (d: number) => new Date(Date.now() - d * DAY);

type DayPoint = { date: string; gross: number; tx: number };

/** Least-squares linear regression over equally spaced points. */
function linearRegression(ys: number[]): { slope: number; intercept: number } {
  const nPts = ys.length;
  if (nPts === 0) return { slope: 0, intercept: 0 };
  const meanX = (nPts - 1) / 2;
  const meanY = ys.reduce((s, v) => s + v, 0) / nPts;
  let num = 0, den = 0;
  for (let i = 0; i < nPts; i++) {
    num += (i - meanX) * (ys[i] - meanY);
    den += (i - meanX) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  return { slope, intercept: meanY - slope * meanX };
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export const GET = route({ permission: 'ai.use' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const branchId = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  const part = ctx.searchParams.get('part');
  const branchFilter = branchId ? Prisma.sql`AND s."branchId" = ${branchId}` : Prisma.empty;

  // ---- Load org + daily sales series (last 90 days, UTC = Africa/Accra) ----
  const [org, dailyRaw, prior30Raw, topProductsRaw, categoryMixRaw] = await Promise.all([
    db.organization.findUnique({ where: { id: orgId }, select: { name: true, currencySymbol: true } }),
    db.$queryRaw`SELECT date_trunc('day', s."createdAt") AS day, COALESCE(SUM(s."total"),0) AS gross, COUNT(*) AS tx
      FROM "Sale" s
      WHERE s."orgId" = ${orgId} AND s."status" IN ('COMPLETED','PARTIALLY_RETURNED','RETURNED')
        AND s."createdAt" >= ${daysAgo(90)} ${branchFilter}
      GROUP BY 1 ORDER BY 1`,
    db.$queryRaw`SELECT COALESCE(SUM(s."total"),0) AS gross FROM "Sale" s
      WHERE s."orgId" = ${orgId} AND s."status" IN ('COMPLETED','PARTIALLY_RETURNED','RETURNED')
        AND s."createdAt" >= ${daysAgo(60)} AND s."createdAt" < ${daysAgo(30)} ${branchFilter}`,
    db.$queryRaw`SELECT l."productId" AS id, MAX(l."productName") AS name, COALESCE(SUM(l.qty),0) AS units, COALESCE(SUM(l."lineTotal"),0) AS revenue
      FROM "SaleLine" l JOIN "Sale" s ON s.id = l."saleId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."createdAt" >= ${daysAgo(30)} ${branchFilter}
      GROUP BY 1 ORDER BY revenue DESC LIMIT 12`,
    db.$queryRaw`SELECT COALESCE(c.name, 'Uncategorised') AS name, COALESCE(SUM(l."lineTotal"),0) AS revenue
      FROM "SaleLine" l JOIN "Sale" s ON s.id = l."saleId"
      JOIN "Product" p ON p.id = l."productId" LEFT JOIN "Category" c ON c.id = p."categoryId"
      WHERE s."orgId" = ${orgId} AND s."status" != 'VOID' AND s."createdAt" >= ${daysAgo(30)} ${branchFilter}
      GROUP BY 1 ORDER BY revenue DESC LIMIT 8`,
  ]);

  // Zero-filled 90-day series.
  const salesByDay = new Map<string, { gross: number; tx: number }>();
  for (const r of dailyRaw as any[]) {
    const d = r.day instanceof Date ? r.day : new Date(r.day);
    salesByDay.set(isoDate(d), { gross: n(r.gross), tx: n(r.tx) });
  }
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const history: DayPoint[] = [];
  for (let i = 89; i >= 0; i--) {
    const d = isoDate(new Date(today.getTime() - i * DAY));
    const v = salesByDay.get(d) ?? { gross: 0, tx: 0 };
    history.push({ date: d, gross: v.gross, tx: v.tx });
  }

  const ccy = org?.currencySymbol ?? 'GH₵';
  const hasData = history.some((h) => h.gross > 0);
  const last30 = history.slice(-30);
  const last30Gross = last30.reduce((s, d) => s + d.gross, 0);
  const prior30Gross = n((prior30Raw as any[])[0]?.gross);
  const trendPct = prior30Gross > 0 ? ((last30Gross - prior30Gross) / prior30Gross) * 100 : null;

  // ---- Weekday seasonality (last 56 days, clamped factors) ----
  const seasonWindow = history.slice(-56);
  const weekdayTotals = new Array(7).fill(0);
  const weekdayCounts = new Array(7).fill(0);
  for (const d of seasonWindow) {
    const wd = new Date(`${d.date}T00:00:00Z`).getUTCDay();
    weekdayTotals[wd] += d.gross;
    weekdayCounts[wd] += 1;
  }
  const overallAvg = seasonWindow.length > 0 ? seasonWindow.reduce((s, d) => s + d.gross, 0) / seasonWindow.length : 0;
  // Monday-first ordering for display.
  const mondayFirst = [1, 2, 3, 4, 5, 6, 0];
  const weekdayProfile = mondayFirst.map((wd) => {
    const avg = weekdayCounts[wd] > 0 ? weekdayTotals[wd] / weekdayCounts[wd] : 0;
    // A weekday with no sales at all gets the minimum factor (0.3) — never 1.0.
    const factor = overallAvg > 0 ? Math.min(2.5, Math.max(0.3, avg / overallAvg)) : 1;
    return {
      weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][mondayFirst.indexOf(wd)],
      avgGross: Math.round(avg),
      factor: Math.round(factor * 100) / 100,
    };
  });
  const factorOf = (dateStr: string) => {
    const wd = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
    return weekdayProfile.find((p, i) => mondayFirst[i] === wd)?.factor ?? 1;
  };

  // ---- Trend + 30-day forecast with confidence band ----
  const grossSeries = history.map((h) => h.gross);
  const { slope, intercept } = linearRegression(grossSeries);
  const fitted = grossSeries.map((_, i) => intercept + slope * i);
  const residuals = grossSeries.map((y, i) => y - fitted[i]);
  const residualMean = residuals.reduce((s, v) => s + v, 0) / (residuals.length || 1);
  const sigma = Math.sqrt(residuals.reduce((s, v) => s + (v - residualMean) ** 2, 0) / (residuals.length || 1));
  const lowConfidence = history.filter((h) => h.gross > 0).length < 14 || !hasData;

  const forecast: { date: string; expected: number; lower: number; upper: number }[] = [];
  for (let h = 1; h <= 30; h++) {
    const d = isoDate(new Date(today.getTime() + h * DAY));
    const trendValue = intercept + slope * (grossSeries.length - 1 + h);
    const expected = Math.max(0, Math.round(trendValue * factorOf(d)));
    const band = Math.round(sigma * (1 + 0.03 * h)); // widens slowly with horizon
    forecast.push({
      date: d,
      expected,
      lower: Math.max(0, expected - band),
      upper: expected + band,
    });
  }

  const forecast7 = forecast.slice(0, 7).reduce((s, f) => s + f.expected, 0);
  const forecast30 = forecast.reduce((s, f) => s + f.expected, 0);
  const avgDaily = Math.round(forecast30 / 30);

  // ---- Product demand cover (branch-scoped stock) ----
  let locationIds: string[] = [];
  if (branchId) {
    const locs = await db.stockLocation.findMany({ where: { branchId }, select: { id: true } });
    locationIds = locs.map((l) => l.id);
  }
  const productIds = (topProductsRaw as any[]).map((p) => p.id);
  const stockRows = productIds.length > 0
    ? await db.inventoryBalance.groupBy({
        by: ['productId'],
        where: {
          productId: { in: productIds },
          ...(locationIds.length > 0 ? { locationId: { in: locationIds } } : branchId ? { id: 'none' } : {}),
        },
        _sum: { quantity: true },
      })
    : [];
  const reorderRows = productIds.length > 0
    ? await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, reorderLevel: true, trackStock: true } })
    : [];
  const stockMap = new Map(stockRows.map((s) => [s.productId, s._sum.quantity ?? 0]));
  const reorderMap = new Map(reorderRows.map((p) => [p.id, p]));

  const products = (topProductsRaw as any[]).map((p) => {
    const onHand = stockMap.get(p.id) ?? 0;
    const reorder = reorderMap.get(p.id)?.reorderLevel ?? 0;
    const trackStock = reorderMap.get(p.id)?.trackStock ?? true;
    const velocity = n(p.units) / 30; // units/day over the last 30 days
    const daysCover = velocity > 0 ? Math.floor(onHand / velocity) : null;
    const status: 'REORDER' | 'WATCH' | 'OK' | 'UNKNOWN'
      = !trackStock ? 'UNKNOWN'
      : (daysCover !== null && daysCover < 7) || (reorder > 0 && onHand <= reorder) ? 'REORDER'
      : daysCover !== null && daysCover < 14 ? 'WATCH'
      : 'OK';
    return {
      id: p.id, name: p.name, units30: n(p.units), revenue30: n(p.revenue),
      velocity: Math.round(velocity * 10) / 10, onHand, reorder, daysCover, status,
    };
  });

  const categories = (categoryMixRaw as any[]).map((c) => ({ name: c.name, revenue: n(c.revenue) }));
  const branchName = branchId ? (await db.branch.findUnique({ where: { id: branchId }, select: { name: true } }))?.name ?? null : null;

  const stats = {
    orgName: org?.name ?? 'Repent Enterprise',
    scope: branchName ? `branch: ${branchName}` : 'all branches',
    hasData,
    history, forecast, weekdayProfile, products, categories,
    kpis: {
      forecast7, forecast30, avgDaily, trendPct, sigma: Math.round(sigma),
      lowConfidence, last30Gross, prior30Gross,
    },
    ccy,
    aiAvailable: aiProviderConfigured(),
  };

  if (part !== 'narrative') return stats;

  // ---- AI narrative (the model narrates the numbers above — never invents) ----
  if (!aiProviderConfigured()) {
    throw new ApiError(503, 'AI_NOT_CONFIGURED', 'No AI provider is configured. Set OPENAI_API_KEY (any OpenAI-compatible provider) to enable AI-written insights. The statistical forecast above is always available.');
  }

  // Task 75: the narrative runs on the registry's default model. Analytical
  // work gets the owner's spec for precision: temperature 0.2 (clinical/docs).
  const chatModel = await getChatModel(orgId);

  const fmtDay = (d: string) => d.slice(5);
  const hist = last30.map((d) => `${fmtDay(d.date)}: ${ghs(d.gross)}`).join(', ');
  const fc = forecast.map((f) => `${fmtDay(f.date)}: ${ghs(f.expected)} (${ghs(f.lower)}–${ghs(f.upper)})`).join(', ');
  const weekdayTxt = weekdayProfile.map((w) => `${w.weekday} avg ${ghs(w.avgGross)} (index ${w.factor.toFixed(2)})`).join(', ');
  const prodTxt = products.slice(0, 8).map((p) =>
    `${p.name}: ${p.units30} units/30d (${p.velocity}/day), ${p.onHand} in stock${p.daysCover !== null ? `, ~${p.daysCover} days cover` : ''}, ${p.status === 'REORDER' ? 'REORDER NOW' : p.status === 'WATCH' ? 'watch' : p.status === 'UNKNOWN' ? 'not tracked' : 'healthy'}`
  ).join('\n');
  const catTxt = categories.map((c) => `${c.name}: ${ghs(c.revenue)}`).join(', ');

  const prompt = `You are the AI forecasting analyst of ${stats.orgName}, a retail business in Ghana (Ghana Cedis, ${ccy}). Below are REAL statistics computed from the live sales database (scope: ${stats.scope}). Narrate them for the owner. Never invent or alter numbers — every figure you mention must come from this data.

SALES — LAST 30 DAYS BY DAY (date: gross): ${hist}

TREND: last 30 days total ${ghs(last30Gross)}${trendPct !== null ? ` (${trendPct >= 0 ? '+' : ''}${trendPct.toFixed(1)}% vs prior 30 days ${ghs(prior30Gross)})` : ' (no prior-period comparison)'}.

FORECAST — NEXT 30 DAYS BY DAY (date: expected (band)): ${fc}
Forecast totals: next 7 days ${ghs(forecast7)}, next 30 days ${ghs(forecast30)}, projected daily average ${ghs(avgDaily)}. Forecast method: linear trend × weekday seasonality; band ≈ ±1σ of residuals (σ=${ghs(Math.round(sigma))}).${lowConfidence ? ' CONFIDENCE IS LOW — fewer than 14 days of sales history; treat the forecast as indicative only and say so.' : ''}

WEEKDAY PROFILE (avg takings): ${weekdayTxt}

TOP PRODUCTS (last 30 days):
${prodTxt || 'No product sales in the period.'}

CATEGORY MIX (last 30 days): ${catTxt || 'No categorised sales.'}
Today is ${isoDate(new Date())} (Africa/Accra).

Write a concise markdown analysis with EXACTLY these sections:
**Executive summary** — 2–3 sentences: where sales are heading and the one number that matters most.
**What's driving it** — the trend, the strongest weekdays, and the categories/products carrying the business.
**Risks to watch** — stock cover problems, expiring pressure implied by slow movers, low confidence if flagged.
**Actions this week** — 3 to 5 concrete, prioritised actions with figures (what to reorder, which days to staff up or push promotions).
Keep it under 350 words. Use ${ccy} amounts exactly as given. Be direct and practical for a Ghanaian retail owner. Output pure markdown only — never HTML tags or entities (no <br>, <b>, &nbsp;…): blank lines between paragraphs, "- " bullets, **bold** for emphasis.`;

  let narrative: string | undefined;
  for (let attempt = 1; attempt <= 2 && !narrative; attempt++) {
    try {
      narrative = await Promise.race([
        aiChatComplete(
          [
            { role: 'assistant', content: prompt },
            { role: 'user', content: 'Write the analysis now, following the exact section structure and rules above.' },
          ],
          { model: chatModel?.code, temperature: 0.2, maxTokens: Math.min(chatModel?.maxTokens ?? 1500, 2000) }
        ),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('AI_TIMEOUT')), 90_000)),
      ]);
    } catch (err) {
      console.error(`[ai/forecast] attempt ${attempt} failed:`, (err as Error)?.message ?? err);
      if (attempt >= 2) throw new ApiError(502, 'AI_UNAVAILABLE', 'The AI service is not responding right now. The statistical forecast is still available — try the insights again in a moment.');
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  await audit({
    orgId, branchId, userId: ctx.user.id, action: 'ai.forecast', entityType: 'AiForecast',
    meta: { scope: stats.scope, forecast30, trendPct: trendPct !== null ? Math.round(trendPct * 10) / 10 : null, model: chatModel?.code ?? null },
  });

  return { narrative };
});
