// Análise insights (SPEC §11, 02/12/2026): unusual categories, small purchases, end-of-month forecast, fixed costs,
// shops, year view, personal inflation, store comparison, cheaper brands, what-if. Pure functions over Explorar's
// data (everything since the first record, aggregated on the device) — no model, no network.

import { categoryPath, childUnder, rootOf, type CategoryIndex } from '@/lib/categories';
import { descKey, normDesc } from '@/lib/cgd-import';
import { productKeyOf, productLabel, type ExploreData, type Fact, type Line } from '@/lib/explore';
import { addDays } from '@/lib/format';
import { BASIS_LABEL, mainBasis, unitPrice, type PriceBasis } from '@/lib/products';
import { isLegalName } from '@/lib/receipt';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
export const mIdx = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
export const mKey = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const daysIn = (i: number) => new Date(Math.floor(i / 12), (i % 12) + 1, 0).getDate();
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (!n) return 0;
  return n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2);
};
const add = <K>(m: Map<K, number>, k: K, v: number) => m.set(k, (m.get(k) ?? 0) + v);
const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

/** Second-level category of a spending row ("Alimentação › Restaurantes"), or the root when spent on it directly. */
export function level2(idx: CategoryIndex, cat: string | null): { key: string; label: string; id: string | null } {
  const root = rootOf(idx, cat);
  if (!root) return { key: 'none', label: 'Por categorizar', id: null };
  const id = childUnder(idx, cat, root) ?? root;
  return { key: id, label: categoryPath(idx, id), id };
}

// ---------------------------------------------------------------------------
// shops: one entry per chain (merchant). Bank/Excel movements without a merchant are matched to a known merchant
// by name ("COMPRA CONTINENTE MATOSINHOS" → Continente), else grouped by their description key.
// ---------------------------------------------------------------------------
export type Shop = { key: string; label: string };
const NO_SHOP: Shop = { key: 'none', label: 'Sem loja' };

export function shopResolver(d: ExploreData) {
  const label = new Map<string, string>();
  for (const m of d.merchants.values()) {
    const store = isLegalName(m.name) ? [...d.stores.values()].find((s) => s.merchant_id === m.id) : undefined;
    label.set(m.id, store?.name ?? m.name);
  }
  const needles = [...label.entries()]
    .filter(([id]) => !isLegalName(d.merchants.get(id)!.name))
    .map(([id, l]) => ({ id, needle: ` ${normDesc(l)} ` }))
    .filter((n) => n.needle.trim().length >= 3)
    .sort((a, b) => b.needle.length - a.needle.length); // "Pingo Doce Express" before "Pingo Doce"
  const merchantShop = (id: string): Shop => ({ key: `m:${id}`, label: label.get(id) ?? '?' });
  const byTx = new Map<string, Shop>();

  return (f: Pick<Fact, 'merchant_id' | 'store_id' | 'transaction_id'>): Shop => {
    const hit = byTx.get(f.transaction_id);
    if (hit) return hit;
    let shop = NO_SHOP;
    const storeMerchant = f.store_id ? d.stores.get(f.store_id)?.merchant_id : undefined;
    const mid = f.merchant_id ?? storeMerchant;
    if (mid && d.merchants.has(mid)) shop = merchantShop(mid);
    else {
      const desc = d.tx.get(f.transaction_id)?.description?.trim();
      if (desc) {
        const nd = ` ${normDesc(desc)} `;
        const known = needles.find((n) => nd.includes(n.needle));
        shop = known ? merchantShop(known.id) : { key: `d:${descKey(desc)}`, label: titleCase(descKey(desc)) };
      }
    }
    byTx.set(f.transaction_id, shop);
    return shop;
  };
}

// ---------------------------------------------------------------------------
// movements (one per transaction, the user's part)
// ---------------------------------------------------------------------------
export type Tx = { id: string; date: string; cents: number; category: string | null; shop: Shop; recurring: boolean };

export function movements(d: ExploreData): Tx[] {
  const shopOf = shopResolver(d);
  const m = new Map<string, Tx & { top: number }>();
  for (const f of d.facts) {
    const e = m.get(f.transaction_id) ?? {
      id: f.transaction_id,
      date: f.date,
      cents: 0,
      category: f.category_id,
      shop: shopOf(f),
      recurring: !!d.tx.get(f.transaction_id)?.recurring,
      top: -Infinity,
    };
    e.cents += f.amount_cents;
    if (f.amount_cents > e.top) {
      e.top = f.amount_cents; // category of the biggest part
      e.category = f.category_id;
    }
    m.set(f.transaction_id, e);
  }
  return [...m.values()].map(({ top: _top, ...t }) => t).sort((a, b) => a.date.localeCompare(b.date));
}

const firstMonth = (dates: string[]) => (dates.length ? Math.min(...dates.map(mIdx)) : null);

// ---------------------------------------------------------------------------
// 1. Unusual this month: each category vs its average of the previous 12 months and the same month last year.
// A running month is compared on the same days (1–25 Nov vs 1–25 of each other month).
// ---------------------------------------------------------------------------
export type Unusual = { key: string; label: string; categoryId: string | null; cents: number; avg: number; diff: number; pct: number | null; lastYear: number | null };

export function unusual(d: ExploreData, idx: CategoryIndex, month: string, today: string, minPct = 0.2, minCents = 1500): Unusual[] {
  const m = mIdx(`${month}-01`);
  const first = firstMonth(d.facts.map((f) => f.date));
  if (first === null) return [];
  const day = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : 31;
  const inWindow = (date: string) => {
    const i = mIdx(date);
    return i >= m - 12 && i <= m && Number(date.slice(8, 10)) <= day;
  };
  // A main category with spending tagged on it directly (e.g. Excel history in "Alimentação", while bank and receipt
  // movements go to Supermercado, Restaurantes…) is compared as a whole: split, its "direct" row would compare
  // old-style tagging with new-style (0 € this month against the Excel average) and the subcategories the reverse.
  const whole = new Set<string>();
  for (const f of d.facts) {
    const root = rootOf(idx, f.category_id);
    if (root && root === f.category_id && f.amount_cents !== 0 && inWindow(f.date)) whole.add(root);
  }
  const group = (cat: string | null) => {
    const root = rootOf(idx, cat);
    return root && whole.has(root) ? { key: root, label: categoryPath(idx, root), id: root } : level2(idx, cat);
  };
  const sums = new Map<string, Map<number, number>>();
  const info = new Map<string, ReturnType<typeof level2>>();
  for (const f of d.facts) {
    if (!inWindow(f.date)) continue;
    const i = mIdx(f.date);
    const c = group(f.category_id);
    info.set(c.key, c);
    const s = sums.get(c.key) ?? new Map<number, number>();
    add(s, i, f.amount_cents);
    sums.set(c.key, s);
  }
  const base = Array.from({ length: 12 }, (_, k) => m - 12 + k).filter((i) => i >= first);
  if (!base.length) return [];
  const out: Unusual[] = [];
  for (const [key, s] of sums) {
    const cents = s.get(m) ?? 0;
    const avg = Math.round(base.reduce((t, i) => t + (s.get(i) ?? 0), 0) / base.length);
    const diff = cents - avg;
    const pct = avg > 0 ? diff / avg : null;
    if (Math.abs(diff) < minCents || (pct !== null && Math.abs(pct) < minPct)) continue;
    const c = info.get(key)!;
    out.push({ key, label: c.label, categoryId: c.id, cents, avg, diff, pct, lastYear: m - 12 >= first ? (s.get(m - 12) ?? 0) : null });
  }
  return out.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}

// ---------------------------------------------------------------------------
// 4. Small purchases (≤ limit) of a month, by category, with what they come to in a year.
// ---------------------------------------------------------------------------
export type Small = { key: string; label: string; count: number; cents: number; avg: number; perYear: number };

export function smallPurchases(txs: Tx[], idx: CategoryIndex, month: string, limit = 1000): { count: number; cents: number; perYear: number; rows: Small[] } {
  const m = mIdx(`${month}-01`);
  const first = firstMonth(txs.map((t) => t.date)) ?? m;
  const small = txs.filter((t) => t.cents > 0 && t.cents <= limit);
  const rows = new Map<string, Small & { base: number; year: number }>();
  for (const t of small) {
    const i = mIdx(t.date);
    if (i < m - 12 || i > m) continue;
    const c = level2(idx, t.category);
    const e = rows.get(c.key) ?? { key: c.key, label: c.label, count: 0, cents: 0, avg: 0, perYear: 0, base: 0, year: 0 };
    if (i === m) {
      e.count += 1;
      e.cents += t.cents;
    }
    if (i < m) e.base += t.cents;
    if (i > m - 12) e.year += t.cents;
    rows.set(c.key, e);
  }
  const baseMonths = Math.max(1, Math.min(12, m - first)); // months before this one that have data
  const yearMonths = Math.max(1, Math.min(12, m - first + 1));
  const list = [...rows.values()]
    .filter((r) => r.count > 0)
    .map(({ base, year, ...r }) => ({ ...r, avg: Math.round(base / baseMonths), perYear: Math.round((year / yearMonths) * 12) }))
    .sort((a, b) => b.cents - a.cents);
  return {
    count: list.reduce((s, r) => s + r.count, 0),
    cents: list.reduce((s, r) => s + r.cents, 0),
    perYear: list.reduce((s, r) => s + r.perYear, 0),
    rows: list,
  };
}

// ---------------------------------------------------------------------------
// 2. Fixed costs: marked "Repete todos os meses", or the same shop/description in ≥ 3 of the last 6 months with a
// stable amount (±15% of its usual one) and about one movement a month (keeps supermarkets out).
// ---------------------------------------------------------------------------
export type Fixed = {
  key: string;
  label: string;
  categoryId: string | null;
  usual: number;
  perYear: number;
  day: number;
  lastDate: string;
  lastCents: number;
  isNew: boolean;
  risePct: number | null;
  stopped: boolean;
  paidThisMonth: boolean;
};

export function fixedCosts(txs: Tx[], today: string): Fixed[] {
  const cur = mIdx(today);
  const groups = new Map<string, Tx[]>();
  for (const t of txs) if (t.shop.key !== 'none' && t.cents > 0) groups.set(t.shop.key, [...(groups.get(t.shop.key) ?? []), t]);
  const out: Fixed[] = [];
  for (const [key, all] of groups) {
    const recent = all.filter((t) => mIdx(t.date) >= cur - 6 && t.date <= today);
    if (!recent.length) continue;
    const monthly = new Map<number, number>();
    for (const t of recent) add(monthly, mIdx(t.date), t.cents);
    const vals = [...monthly.values()];
    const usual = median(vals);
    const stable = vals.filter((v) => Math.abs(v - usual) <= 0.15 * usual).length;
    const flagged = recent.some((t) => t.recurring);
    if (!flagged && !(monthly.size >= 3 && stable >= 3 && recent.length / monthly.size <= 1.5)) continue;
    const last = recent[recent.length - 1];
    const lastI = mIdx(last.date);
    const before = [...monthly.entries()].filter(([i]) => i < lastI).map(([, v]) => v);
    const prev = median(before);
    const lastMonth = monthly.get(lastI) ?? last.cents;
    out.push({
      key,
      label: last.shop.label,
      categoryId: last.category,
      usual,
      perYear: usual * 12,
      day: Number(last.date.slice(8, 10)),
      lastDate: last.date,
      lastCents: lastMonth,
      isNew: mIdx(all[0].date) >= cur - 2,
      risePct: before.length >= 2 && prev > 0 && lastMonth > prev * 1.05 ? (lastMonth - prev) / prev : null,
      stopped: last.date < addDays(today, -60),
      paidThisMonth: lastI === cur,
    });
  }
  return out.sort((a, b) => Number(a.stopped) - Number(b.stopped) || b.usual - a.usual);
}

// ---------------------------------------------------------------------------
// 5a. End-of-month forecast (current month): spent so far + fixed costs not paid yet + everyday spending per day
// (the 3 previous months, without fixed costs or one-off purchases over 150 €) × days left.
// ---------------------------------------------------------------------------
export const ONE_OFF = 15000;
export type Forecast = { spent: number; due: number; dueItems: Fixed[]; variable: number; total: number; daysLeft: number };

export function forecast(txs: Tx[], fixed: Fixed[], today: string): Forecast | null {
  const cur = mIdx(today);
  const day = Number(today.slice(8, 10));
  const daysLeft = daysIn(cur) - day;
  if (daysLeft <= 0) return null;
  const active = fixed.filter((f) => !f.stopped);
  const fixedKeys = new Set(active.map((f) => f.key));
  const spent = txs.filter((t) => mIdx(t.date) === cur && t.date <= today).reduce((s, t) => s + t.cents, 0);
  const dueItems = active.filter((f) => !f.paidThisMonth);
  const due = dueItems.reduce((s, f) => s + f.usual, 0);
  const prev = [cur - 3, cur - 2, cur - 1];
  const prevDays = prev.reduce((s, i) => s + daysIn(i), 0);
  const everyday = txs.filter((t) => prev.includes(mIdx(t.date)) && !fixedKeys.has(t.shop.key) && t.cents <= ONE_OFF).reduce((s, t) => s + t.cents, 0);
  const variable = Math.round((everyday / prevDays) * daysLeft);
  return { spent, due, dueItems, variable, total: spent + due + variable, daysLeft };
}

// ---------------------------------------------------------------------------
// 3. Shops of a year: total, visits, average ticket, change vs the same period of the previous year.
// ---------------------------------------------------------------------------
export type ShopRow = { key: string; label: string; cents: number; visits: number; avgTicket: number; prev: number; change: number | null };

export function yearPeriod(year: number, today: string) {
  const running = year === Number(today.slice(0, 4));
  const md = running ? today.slice(4) : '-12-31';
  return { from: `${year}-01-01`, to: `${year}${md}`, prevFrom: `${year - 1}-01-01`, prevTo: `${year - 1}${md}`, running };
}

export function shopRanking(txs: Tx[], year: number, today: string): ShopRow[] {
  const p = yearPeriod(year, today);
  const m = new Map<string, ShopRow>();
  for (const t of txs) {
    if (t.shop.key === 'none' || t.cents <= 0) continue;
    const now = t.date >= p.from && t.date <= p.to;
    const before = t.date >= p.prevFrom && t.date <= p.prevTo;
    if (!now && !before) continue;
    const e = m.get(t.shop.key) ?? { key: t.shop.key, label: t.shop.label, cents: 0, visits: 0, avgTicket: 0, prev: 0, change: null };
    if (now) {
      e.cents += t.cents;
      e.visits += 1;
    } else e.prev += t.cents;
    m.set(t.shop.key, e);
  }
  return [...m.values()]
    .filter((r) => r.cents > 0)
    .map((r) => ({ ...r, avgTicket: Math.round(r.cents / r.visits), change: r.prev > 0 ? (r.cents - r.prev) / r.prev : null }))
    .sort((a, b) => b.cents - a.cents);
}

// ---------------------------------------------------------------------------
// 5b. Year view: income, spending, saved and savings rate per year; categories vs the previous year.
// ---------------------------------------------------------------------------
export type YearRow = { year: number; income: number; expense: number; saved: number; rate: number | null };

export function yearRows(d: ExploreData, incomes: { date: string; amount_cents: number }[]): YearRow[] {
  const inc = new Map<number, number>();
  const exp = new Map<number, number>();
  for (const i of incomes) add(inc, Number(i.date.slice(0, 4)), i.amount_cents);
  for (const f of d.facts) add(exp, Number(f.date.slice(0, 4)), f.amount_cents);
  const years = [...new Set([...inc.keys(), ...exp.keys()])].sort((a, b) => b - a);
  return years.map((year) => {
    const income = inc.get(year) ?? 0;
    const expense = exp.get(year) ?? 0;
    return { year, income, expense, saved: income - expense, rate: income > 0 ? (income - expense) / income : null };
  });
}

export type CategoryChange = { key: string; label: string; cents: number; prev: number; diff: number };

export function categoriesVsLastYear(d: ExploreData, idx: CategoryIndex, year: number, today: string): CategoryChange[] {
  const p = yearPeriod(year, today);
  const m = new Map<string, CategoryChange>();
  for (const f of d.facts) {
    const now = f.date >= p.from && f.date <= p.to;
    const before = f.date >= p.prevFrom && f.date <= p.prevTo;
    if (!now && !before) continue;
    const c = level2(idx, f.category_id);
    const e = m.get(c.key) ?? { key: c.key, label: c.label, cents: 0, prev: 0, diff: 0 };
    if (now) e.cents += f.amount_cents;
    else e.prev += f.amount_cents;
    m.set(c.key, e);
  }
  return [...m.values()].map((e) => ({ ...e, diff: e.cents - e.prev })).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}

// ---------------------------------------------------------------------------
// price helpers shared by 6–8: comparable unit price of each line, its shop, and how much was bought (in that unit)
// ---------------------------------------------------------------------------
type Priced = { l: Line; cents: number; basis: PriceBasis; amount: number; shop: Shop };

function priced(d: ExploreData, from: string, to: string): Priced[] {
  const shopOf = shopResolver(d);
  const factOf = new Map(d.facts.map((f) => [f.transaction_id, f]));
  const out: Priced[] = [];
  for (const l of d.lines) {
    if (l.date < from || l.date > to) continue;
    const p = unitPrice(l);
    if (!p || p.cents <= 0) continue;
    const f = factOf.get(l.transaction_id);
    const shop = shopOf({ merchant_id: f?.merchant_id ?? null, store_id: l.store_id ?? f?.store_id ?? null, transaction_id: l.transaction_id });
    out.push({ l, cents: p.cents, basis: p.basis, amount: l.total_cents / p.cents, shop });
  }
  return out;
}

const groupBy = <T>(xs: T[], key: (x: T) => string | null) => {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    if (k !== null) m.set(k, [...(m.get(k) ?? []), x]);
  }
  return m;
};

/** Average price paid per unit (total ÷ amount, so bigger purchases weigh more). */
const avgPrice = (ps: Priced[]) => {
  const amount = ps.reduce((s, p) => s + p.amount, 0);
  return amount > 0 ? Math.round(ps.reduce((s, p) => s + p.l.total_cents, 0) / amount) : 0;
};

/** Lines of one product on the basis most of them share. */
function onMainBasis(ps: Priced[]): { basis: PriceBasis; ps: Priced[] } | null {
  const basis = mainBasis(ps);
  return basis ? { basis, ps: ps.filter((p) => p.basis === basis) } : null;
}

const brandKey = (b: string | null) => (b?.trim() ? normDesc(b) : null);

// ---------------------------------------------------------------------------
// 6. Personal inflation: same product + brand, price 12 months ago (3-month window) vs the last 3 months,
// weighted by what is spent on each.
// ---------------------------------------------------------------------------
export type PriceChange = { key: string; name: string; basisLabel: string; before: number; after: number; pct: number; weight: number };
export type Inflation = { pct: number; products: number; up: PriceChange[]; down: PriceChange[]; baseFrom: string; baseTo: string };
export type InflationSpan = 12 | 24 | 'ever';

export function inflation(d: ExploreData, today: string, span: InflationSpan): Inflation | null {
  const cur = mIdx(today);
  const recentFrom = `${mKey(cur - 2)}-01`;
  const lineFirst = firstMonth(d.lines.map((l) => l.date));
  if (lineFirst === null) return null;
  const b0 = span === 'ever' ? lineFirst : cur - span - 2;
  if (b0 + 2 >= cur - 2) return null; // windows would overlap
  const baseFrom = `${mKey(b0)}-01`;
  const baseTo = `${mKey(b0 + 2)}-${daysIn(b0 + 2)}`;
  const all = priced(d, baseFrom, today);
  const byKey = groupBy(all, (p) => {
    const b = brandKey(p.l.brand);
    return `${productKeyOf(p.l)}|${b ?? ''}`;
  });
  const changes: PriceChange[] = [];
  for (const [key, ps0] of byKey) {
    const mb = onMainBasis(ps0);
    if (!mb) continue;
    const before = mb.ps.filter((p) => p.l.date <= baseTo);
    const after = mb.ps.filter((p) => p.l.date >= recentFrom);
    if (!before.length || !after.length) continue;
    const pb = avgPrice(before);
    const pa = avgPrice(after);
    if (pb <= 0 || pa <= 0) continue;
    const l = after[after.length - 1].l;
    changes.push({
      key,
      name: `${productLabel(d, l)}${l.brand ? ` · ${l.brand}` : ''}`,
      basisLabel: BASIS_LABEL[mb.basis],
      before: pb,
      after: pa,
      pct: pa / pb - 1,
      weight: [...before, ...after].reduce((s, p) => s + p.l.my_cents, 0),
    });
  }
  const w = changes.reduce((s, c) => s + c.weight, 0);
  if (!changes.length || w <= 0) return null;
  const pct = changes.reduce((s, c) => s + c.weight * (1 + c.pct), 0) / w - 1;
  return {
    pct,
    products: changes.length,
    up: changes.filter((c) => c.pct > 0.005).sort((a, b) => b.pct - a.pct).slice(0, 5),
    down: changes.filter((c) => c.pct < -0.005).sort((a, b) => a.pct - b.pct).slice(0, 5),
    baseFrom,
    baseTo,
  };
}

// ---------------------------------------------------------------------------
// 7. Store comparison (last 12 months): products bought in two shops, priced per kg / l / piece. Generic product by
// default (own brands differ by chain); `sameBrand` compares identical branded products only.
// ---------------------------------------------------------------------------
export type PairItem = { key: string; name: string; basisLabel: string; cheapPrice: number; dearPrice: number; spend: number };
export type ShopPair = { cheaper: string; dearer: string; pct: number; common: number; items: PairItem[] };
export type StoreComparison = { pairs: ShopPair[]; saving: number; products: number };

export function storeComparison(d: ExploreData, today: string, sameBrand: boolean): StoreComparison {
  const from = `${mKey(mIdx(today) - 11)}-01`;
  const all = priced(d, from, today).filter((p) => p.shop.key !== 'none');
  const byKey = groupBy(all, (p) => {
    if (!sameBrand) return productKeyOf(p.l);
    const b = brandKey(p.l.brand);
    return b ? `${productKeyOf(p.l)}|${b}` : null;
  });

  type Prod = { key: string; name: string; basisLabel: string; spend: number; shops: Map<string, { label: string; price: number; amount: number }> };
  const prods: Prod[] = [];
  let saving = 0;
  for (const [key, ps0] of byKey) {
    const mb = onMainBasis(ps0);
    if (!mb) continue;
    const byShop = groupBy(mb.ps, (p) => p.shop.key);
    if (byShop.size < 2) continue;
    const shops = new Map([...byShop.entries()].map(([k, ps]) => [k, { label: ps[0].shop.label, price: avgPrice(ps), amount: ps.reduce((s, p) => s + p.amount, 0) }]));
    const min = Math.min(...[...shops.values()].map((s) => s.price));
    for (const s of shops.values()) saving += Math.max(0, Math.round(s.amount * (s.price - min)));
    const l = mb.ps[mb.ps.length - 1].l;
    prods.push({
      key,
      name: `${productLabel(d, l)}${sameBrand && l.brand ? ` · ${l.brand}` : ''}`,
      basisLabel: BASIS_LABEL[mb.basis],
      spend: mb.ps.reduce((s, p) => s + p.l.my_cents, 0),
      shops,
    });
  }

  const pairs = new Map<string, { a: string; b: string; items: Prod[] }>();
  for (const p of prods) {
    const keys = [...p.shops.keys()].sort();
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++) {
        const k = `${keys[i]}|${keys[j]}`;
        const e = pairs.get(k) ?? { a: keys[i], b: keys[j], items: [] };
        e.items.push(p);
        pairs.set(k, e);
      }
  }

  const out: ShopPair[] = [];
  for (const { a, b, items } of pairs.values()) {
    const w = items.reduce((s, p) => s + p.spend, 0) || 1;
    const ratio = (x: string, y: string) => items.reduce((s, p) => s + p.spend * (p.shops.get(x)!.price / p.shops.get(y)!.price), 0) / w;
    const [cheap, dear] = ratio(b, a) <= 1 ? [b, a] : [a, b];
    const first = items[0].shops;
    out.push({
      cheaper: first.get(cheap)!.label,
      dearer: first.get(dear)!.label,
      pct: 1 - ratio(cheap, dear),
      common: items.length,
      items: items
        .map((p) => ({ key: p.key, name: p.name, basisLabel: p.basisLabel, cheapPrice: p.shops.get(cheap)!.price, dearPrice: p.shops.get(dear)!.price, spend: p.spend }))
        .sort((x, y) => y.spend - x.spend),
    });
  }
  out.sort((x, y) => y.common - x.common || y.pct - x.pct);
  return { pairs: out, saving, products: prods.length };
}

// ---------------------------------------------------------------------------
// 8. Cheaper brands (last 12 months): for each brand bought, a cheaper brand of the same product the user has also
// bought, and what switching would have saved.
// ---------------------------------------------------------------------------
export type BrandSwap = { key: string; product: string; brand: string; price: number; cheaper: string; cheaperPrice: number; basisLabel: string; saving: number };

export function cheaperBrands(d: ExploreData, today: string): BrandSwap[] {
  const from = `${mKey(mIdx(today) - 11)}-01`;
  const all = priced(d, from, today).filter((p) => brandKey(p.l.brand));
  const out: BrandSwap[] = [];
  for (const [key, ps0] of groupBy(all, (p) => productKeyOf(p.l))) {
    const mb = onMainBasis(ps0);
    if (!mb) continue;
    const brands = [...groupBy(mb.ps, (p) => brandKey(p.l.brand)).values()].map((ps) => ({
      name: ps[ps.length - 1].l.brand!.trim(),
      price: avgPrice(ps),
      amount: ps.reduce((s, p) => s + p.amount, 0),
    }));
    if (brands.length < 2) continue;
    const cheapest = brands.reduce((x, y) => (y.price < x.price ? y : x));
    const product = productLabel(d, mb.ps[0].l);
    for (const b of brands) {
      if (b === cheapest || b.price < cheapest.price * 1.03) continue;
      const saving = Math.round(b.amount * (b.price - cheapest.price));
      if (saving < 50) continue;
      out.push({ key: `${key}|${b.name}`, product, brand: b.name, price: b.price, cheaper: cheapest.name, cheaperPrice: cheapest.price, basisLabel: BASIS_LABEL[mb.basis], saving });
    }
  }
  return out.sort((a, b) => b.saving - a.saving);
}

// ---------------------------------------------------------------------------
// 9. What-if: a category's average month (last 12 months before `month`, or the months with data) and the
// savings rate over the same months.
// ---------------------------------------------------------------------------
export type WhatIfBase = { monthly: number; income: number; expense: number; months: number };

export function whatIfBase(d: ExploreData, idx: CategoryIndex, incomes: { date: string; amount_cents: number }[], rootId: string | null, today: string): WhatIfBase {
  const cur = mIdx(today);
  const first = firstMonth(d.facts.map((f) => f.date)) ?? cur;
  const lo = Math.max(first, cur - 12);
  const months = Math.max(1, cur - lo); // full months before the current one
  const inWindow = (iso: string) => mIdx(iso) >= lo && mIdx(iso) < cur;
  let cat = 0;
  let expense = 0;
  for (const f of d.facts) {
    if (!inWindow(f.date)) continue;
    expense += f.amount_cents;
    if (rootOf(idx, f.category_id) === rootId) cat += f.amount_cents;
  }
  const income = incomes.filter((i) => inWindow(i.date)).reduce((s, i) => s + i.amount_cents, 0);
  return { monthly: Math.round(cat / months), income, expense, months };
}
