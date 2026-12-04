import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { AnoTab } from '@/components/analysis/ano';
import { ForecastCard, SmallCard, UnusualCard, WhatIf } from '@/components/analysis/mes';
import { PouparTab } from '@/components/analysis/poupar';
import { CategoryExpenses } from '@/components/category-expenses';
import { MonthSwitcher, useMonth, type Month } from '@/components/month-switcher';
import { PairedBars } from '@/components/charts';
import { PriceComparisonView } from '@/components/price-comparison';
import { Screen } from '@/components/screen';
import { Card, Chip, Muted, Segmented } from '@/components/ui';
import { chartColors, colors, radius, space } from '@/constants/theme';
import { focus, lastMonths, monthly, monthRoots, mostRepeated, priceHistory, productKey as keyOfLine, topProducts, type Income, type TopMode } from '@/lib/analysis';
import { categoryPath, rootOf } from '@/lib/categories';
import { EVER_FROM, loadExploreData, productLabel, subtree } from '@/lib/explore';
import { MONTHS, MONTHS_SHORT, formatEUR, monthEnd, todayISO } from '@/lib/format';
import { fetchAll } from '@/lib/import-io';
import { movements } from '@/lib/insights';
import { useCategories } from '@/lib/queries';
import { supabase } from '@/lib/supabase';

const SPANS = [3, 6, 12] as const;
type Tab = 'mes' | 'ano' | 'poupar';
const TABS: { value: Tab; label: string }[] = [
  { value: 'mes', label: 'Mês' },
  { value: 'ano', label: 'Ano' },
  { value: 'poupar', label: 'Poupar' },
];
const TOP_MODES: { value: TopMode; label: string }[] = [
  { value: 'count', label: 'Mais comprados' },
  { value: 'spent', label: 'Mais gasto' },
  { value: 'price', label: 'Mais caros' },
];

export default function Analise() {
  const { index } = useCategories();
  const today = todayISO();
  const [span, setSpan] = useState<(typeof SPANS)[number]>(6);
  const [tab, setTab] = useState<Tab>('mes');
  const current = today.slice(0, 7);
  const month = useMonth();
  const selMonth = `${month.year}-${String(month.month0 + 1).padStart(2, '0')}`;
  // the bars end at `end`; it only moves when the picked month falls outside them
  const [end, setEnd] = useState(current);
  const months = useMemo(() => lastMonths(`${end}-01`, span), [end, span]);
  const [rootPick, setRootPick] = useState<string | null | undefined>(undefined); // undefined = biggest
  const [productPick, setProductPick] = useState<string | null>(null);
  const [topMode, setTopMode] = useState<TopMode>('count');
  const [subPick, setSubPick] = useState<string | null>(null); // subcategory row whose expenses are listed ('all' = whole category)

  // same cache entry as Explorar › Desde sempre: everything is aggregated on the device
  const data = useQuery({ queryKey: ['explore', EVER_FROM, today], queryFn: () => loadExploreData(EVER_FROM, today), staleTime: 60_000 });
  const incomes = useQuery({
    queryKey: ['incomes', 'ever'],
    queryFn: () =>
      fetchAll<Income>((a, b) =>
        supabase.from('transactions').select('date, amount_cents').eq('kind', 'income').order('date').order('id').range(a, b),
      ),
    staleTime: 60_000,
  });

  const d = data.data;
  const txs = useMemo(() => (d ? movements(d) : []), [d]);
  const prevMonth = lastMonths(`${selMonth}-01`, 2)[0];

  const rows = useMemo(() => (d && incomes.data ? monthly(d, incomes.data, months) : []), [d, incomes.data, months]);
  const roots = useMemo(() => (d ? monthRoots(d, index, selMonth) : []), [d, index, selMonth]);
  const rootKey = rootPick !== undefined && roots.some((r) => r.key === (rootPick ?? 'none')) ? rootPick : roots[0] ? (roots[0].key === 'none' ? null : roots[0].key) : undefined;
  // a month still running is compared with the same days of the previous one (1–25 Nov vs 1–25 Oct)
  const running = selMonth === today.slice(0, 7);
  const prevY = Number(prevMonth.slice(0, 4));
  const prevM0 = Number(prevMonth.slice(5, 7)) - 1;
  const prevLastDay = Math.min(Number(today.slice(8, 10)), Number(monthEnd(prevY, prevM0).slice(8, 10)));
  const prevTo = running ? `${prevMonth}-${String(prevLastDay).padStart(2, '0')}` : undefined;
  const f = useMemo(
    () => (d && rootKey !== undefined ? focus(d, index, rootKey, selMonth, prevMonth, prevTo) : null),
    [d, index, rootKey, selMonth, prevMonth, prevTo],
  );
  const monthFrom = `${selMonth}-01`;
  const monthTo = running ? today : monthEnd(Number(selMonth.slice(0, 4)), Number(selMonth.slice(5, 7)) - 1);
  const subMatch = useMemo((): ((c: string | null) => boolean) | null => {
    if (!subPick || rootKey === undefined) return null;
    if (subPick === 'all') return (c) => rootOf(index, c) === rootKey;
    if (subPick === 'none') return (c) => c === rootKey; // spending booked on the category itself ("(geral)")
    const ids = subtree(index, subPick);
    return (c) => !!c && ids.has(c);
  }, [subPick, rootKey, index]);
  const products = useMemo(() => (d ? topProducts(d, selMonth, 5, topMode) : []), [d, selMonth, topMode]);
  const fallbackProduct = useMemo(() => (d ? mostRepeated(d) : null), [d]);
  const productKey = productPick ?? products.find((p) => p.purchases >= 2)?.key ?? fallbackProduct?.key ?? products[0]?.key ?? null;
  const productName = useMemo(() => {
    const l = productKey ? d?.lines.find((x) => keyOfLine(x) === productKey) : undefined;
    return l && d ? productLabel(d, l) : undefined;
  }, [d, productKey]);
  const prices = useMemo(() => (d && productKey ? priceHistory(d, productKey) : null), [d, productKey]);

  const pick = (next: Month | ((prev: Month) => Month)) => {
    const m = typeof next === 'function' ? next({ year: month.year, month0: month.month0 }) : next;
    const key = `${m.year}-${String(m.month0 + 1).padStart(2, '0')}`;
    month.setMonth(m);
    if (!months.includes(key)) setEnd(key);
    setRootPick(undefined);
    setProductPick(null);
    setSubPick(null);
  };
  const switcher = {
    ...month,
    setMonth: pick,
    shift: (delta: number) => {
      const d = new Date(month.year, month.month0 + delta, 1);
      pick({ year: d.getFullYear(), month0: d.getMonth() });
    },
  };
  const pickKey = (k: string) => pick({ year: Number(k.slice(0, 4)), month0: Number(k.slice(5, 7)) - 1 });
  const endLabel = end === current ? '' : ` (até ${MONTHS[Number(end.slice(5, 7)) - 1]} ${end.slice(0, 4)})`;

  const saved = rows.reduce((s, r) => s + r.income - r.expense, 0);
  const monthName = MONTHS[Number(selMonth.slice(5, 7)) - 1];
  const prevName = running ? `1–${prevLastDay} ${MONTHS_SHORT[prevM0]}` : MONTHS[prevM0];
  const maxSub = Math.max(1, ...(f?.subs.map((s) => s.cents) ?? []));

  const loading = data.isLoading || incomes.isLoading;
  const error = data.error ?? incomes.error;

  return (
    <Screen title="Análise">
      <Segmented options={TABS} value={tab} onChange={setTab} />
      {loading && <ActivityIndicator />}
      {error && <Text style={styles.error}>{error.message}</Text>}
      {d && incomes.data && tab === 'ano' && <AnoTab d={d} incomes={incomes.data} index={index} txs={txs} today={today} />}
      {d && tab === 'poupar' && <PouparTab d={d} today={today} />}

      {tab === 'mes' && (
      <>
      <MonthSwitcher {...switcher} />
      <View style={styles.chips}>
        {SPANS.map((n) => (
          <Chip key={n} label={end === current ? `Últimos ${n} meses` : `${n} meses`} selected={span === n} onPress={() => setSpan(n)} />
        ))}
      </View>

      {d && incomes.data && (
        <>
          <Card>
            <View style={styles.headRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Receitas vs despesas</Text>
                <Muted>
                  {saved >= 0 ? `Poupou ${formatEUR(saved)}` : `Gastou mais ${formatEUR(-saved)} do que recebeu`} em {span} meses{endLabel}
                </Muted>
              </View>
              <View style={{ gap: 4 }}>
                <Legend color={chartColors.income} label="Receitas" />
                <Legend color={chartColors.expense} label="Despesas" />
              </View>
            </View>
            <PairedBars
              pairs={rows.map((r) => ({ key: r.key, label: r.label, a: r.income, b: r.expense }))}
              selected={selMonth}
              onSelect={pickKey}
              labels={['receitas', 'despesas']}
              label="Receitas e despesas por mês"
            />
            {rows.find((r) => r.key === selMonth) && (
              <Text style={styles.readout}>
                {monthName}: receitas {formatEUR(rows.find((r) => r.key === selMonth)!.income)} · despesas {formatEUR(rows.find((r) => r.key === selMonth)!.expense)}
              </Text>
            )}
          </Card>

          {selMonth === current && <ForecastCard txs={txs} today={today} />}
          <UnusualCard d={d} index={index} month={selMonth} today={today} onPrevious={() => switcher.shift(-1)} />

          <Card>
            {roots.length === 0 ? (
              <Muted>Sem despesas em {monthName}.</Muted>
            ) : (
              <>
                <View style={styles.chips}>
                  {roots.slice(0, 6).map((r) => (
                    <Chip key={r.key} label={r.label} selected={(rootKey ?? 'none') === r.key} onPress={() => (setRootPick(r.key === 'none' ? null : r.key), setSubPick(null))} />
                  ))}
                </View>
                {f && (
                  <>
                    <View style={styles.headRow}>
                      <View style={{ flex: 1 }}>
                        <Muted>
                          {monthName} · {roots.find((r) => r.key === (rootKey ?? 'none'))?.label}
                        </Muted>
                        <Text style={styles.big}>{formatEUR(f.total)}</Text>
                      </View>
                      {f.change !== null && (
                        <Text style={[styles.badge, f.change > 0 ? styles.badgeUp : styles.badgeDown]}>
                          {f.change > 0 ? '+' : '−'}
                          {Math.abs(Math.round(f.change * 100))}% que em {prevName}
                        </Text>
                      )}
                    </View>
                    {f.subs.map((s) => (
                      <Pressable
                        key={s.key}
                        style={{ gap: 5 }}
                        accessibilityRole="button"
                        accessibilityLabel={`${s.label}: ${formatEUR(s.cents)}`}
                        accessibilityHint="Mostra as despesas"
                        onPress={() => setSubPick(subPick === s.key ? null : s.key)}>
                        <View style={styles.subTop}>
                          <Text style={[styles.subName, subPick === s.key && styles.subSel]} numberOfLines={1}>{s.label}</Text>
                          <Text style={styles.subAmount}>{formatEUR(s.cents)}</Text>
                          <Text style={styles.chev}>{subPick === s.key ? '⌄' : '›'}</Text>
                        </View>
                        <View style={styles.track}>
                          <View style={[styles.fill, { width: `${Math.max(0, (s.cents / maxSub) * 100)}%` }]} />
                        </View>
                      </Pressable>
                    ))}
                    {subPick !== 'all' && (
                      <Pressable accessibilityRole="button" onPress={() => setSubPick('all')} hitSlop={6}>
                        <Text style={styles.linkText}>Ver todas as despesas ›</Text>
                      </Pressable>
                    )}
                    {subMatch && (
                      <View style={{ gap: space.xs }}>
                        <Text style={styles.listTitle}>
                          {subPick === 'all' ? roots.find((r) => r.key === (rootKey ?? 'none'))?.label : f.subs.find((s) => s.key === subPick)?.label} · {monthName}
                        </Text>
                        <CategoryExpenses from={monthFrom} to={monthTo} match={subMatch} matchKey={`${rootKey}|${subPick}`} />
                      </View>
                    )}
                    {f.shops.length > 0 && (
                      <View style={styles.tags}>
                        {f.shops.map((s) => (
                          <Text key={s.key} style={styles.tag}>
                            {s.label} {formatEUR(s.cents)}
                          </Text>
                        ))}
                      </View>
                    )}
                    <WhatIf
                      d={d}
                      index={index}
                      incomes={incomes.data}
                      rootId={rootKey ?? null}
                      rootLabel={roots.find((r) => r.key === (rootKey ?? 'none'))?.label ?? ''}
                      today={today}
                    />
                  </>
                )}
              </>
            )}
          </Card>

          <SmallCard txs={txs} index={index} month={selMonth} />

          <Card>
            <Text style={styles.cardTitle}>Produtos em {monthName}</Text>
            <View style={styles.chips}>
              {TOP_MODES.map((m) => (
                <Chip key={m.value} label={m.label} selected={topMode === m.value} onPress={() => setTopMode(m.value)} />
              ))}
            </View>
            {products.length === 0 && <Muted>Sem talões digitalizados neste mês.</Muted>}
            {products.map((p, i) => (
              <Pressable
                key={p.key}
                accessibilityRole="button"
                accessibilityHint="Mostra a evolução do preço"
                onPress={() => setProductPick(p.key)}
                style={[styles.prodRow, i > 0 && styles.prodBorder]}>
                <Text style={styles.rank}>#{i + 1}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.prodName, productKey === p.key && { color: colors.accent }]}>{p.name}</Text>
                  <Muted>
                    {p.purchases}× · {categoryPath(index, p.categoryId)}
                    {topMode === 'price' ? ` · total ${formatEUR(p.cents)}` : ''}
                  </Muted>
                </View>
                <Text style={styles.prodTotal}>{formatEUR(topMode === 'price' ? p.maxPrice : p.cents)}</Text>
              </Pressable>
            ))}
          </Card>

          <Card>
            <View style={styles.headRow}>
              <Text style={[styles.cardTitle, { flex: 1 }]}>Evolução de preço</Text>
              {productName && <Muted>{productName}</Muted>}
            </View>
            <PriceComparisonView prices={prices} name={productName ?? 'produto'} />
          </Card>
        </>
      )}
      </>
      )}
    </Screen>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legend}>
      <View style={[styles.swatch, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  error: { color: colors.danger, fontSize: 14 },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  cardTitle: { fontSize: 16, fontWeight: '600', color: colors.ink },
  readout: { fontSize: 13, color: colors.muted },
  subSel: { color: colors.accent, fontWeight: '600' },
  chev: { fontSize: 14, color: colors.muted, width: 14, textAlign: 'center' },
  linkText: { fontSize: 14, color: colors.accent, fontWeight: '600', paddingVertical: 4 },
  listTitle: { fontSize: 14, fontWeight: '600', color: colors.ink, marginTop: space.sm },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  legendText: { fontSize: 12, color: colors.ink },
  big: { fontSize: 22, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  badge: { fontSize: 12, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, overflow: 'hidden' },
  badgeUp: { backgroundColor: '#FDF3EA', color: '#9A4309' },
  badgeDown: { backgroundColor: '#E8F5EF', color: '#17785A' },
  subTop: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
  subName: { flex: 1, fontSize: 13, color: colors.ink },
  subAmount: { fontSize: 13, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  track: { height: 10, borderRadius: 5, backgroundColor: '#EEF0F3', overflow: 'hidden' },
  fill: { height: 10, borderRadius: 5, backgroundColor: chartColors.bar },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingTop: 4 },
  tag: { fontSize: 12, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.sm, backgroundColor: '#EEF0F3', color: colors.ink, overflow: 'hidden' },
  prodRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10, minHeight: 44 },
  prodBorder: { borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  rank: { width: 28, fontSize: 13, fontWeight: '600', color: colors.muted },
  prodName: { fontSize: 14, fontWeight: '600', color: colors.ink },
  prodTotal: { fontSize: 14, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
});
