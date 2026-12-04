import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { CardTitle, InfoRow, MoreLink, styles } from '@/components/analysis/shared';
import { Card, Chip, Muted } from '@/components/ui';
import type { Income } from '@/lib/analysis';
import type { CategoryIndex } from '@/lib/categories';
import type { ExploreData } from '@/lib/explore';
import { MONTHS, formatEUR } from '@/lib/format';
import { ONE_OFF, fixedCosts, forecast, smallPurchases, unusual, whatIfBase, type Tx } from '@/lib/insights';

const SMALL_LIMIT = 1000; // purchases up to 10 €
const EARLY_DAYS = 8;

const monthName = (key: string) => MONTHS[Number(key.slice(5, 7)) - 1];

/** End-of-month forecast (current month only). */
export function ForecastCard({ txs, today }: { txs: Tx[]; today: string }) {
  const f = useMemo(() => forecast(txs, fixedCosts(txs, today), today), [txs, today]);
  if (!f) return null;
  const names = f.dueItems.slice(0, 3).map((x) => x.label).join(', ');
  return (
    <Card>
      <CardTitle hint={`Ao ritmo dos últimos 3 meses · compras acima de ${formatEUR(ONE_OFF, { decimals: false })} não contam para o dia a dia`}>Previsão para o fim de {monthName(today)}</CardTitle>
      <Text style={styles.big}>≈ {formatEUR(f.total, { decimals: false })}</Text>
      <Muted>
        Já gastou {formatEUR(f.spent, { decimals: false })}
        {f.due > 0 ? ` · fixos por pagar ${formatEUR(f.due, { decimals: false })} (${names}${f.dueItems.length > 3 ? '…' : ''})` : ''} · dia a dia ≈{' '}
        {formatEUR(f.variable, { decimals: false })} nos próximos {f.daysLeft} {f.daysLeft === 1 ? 'dia' : 'dias'}.
      </Muted>
    </Card>
  );
}

/** Categories well above or below their usual month. */
export function UnusualCard({ d, index, month, today, onPrevious }: { d: ExploreData; index: CategoryIndex; month: string; today: string; onPrevious: () => void }) {
  const rows = useMemo(() => unusual(d, index, month, today), [d, index, month, today]);
  const [all, setAll] = useState(false);
  const running = month === today.slice(0, 7);
  const day = Number(today.slice(8, 10));
  if (running && day < EARLY_DAYS) {
    // a few days in, any purchase looks unusual
    return (
      <Card>
        <CardTitle>Fora do normal em {monthName(month)}</CardTitle>
        <Muted>Ainda é cedo para comparar (dia {day}). A comparação aparece a partir do dia {EARLY_DAYS}.</Muted>
        <MoreLink label="Ver o mês anterior ›" onPress={onPrevious} />
      </Card>
    );
  }
  const ly = `${monthName(month)} ${Number(month.slice(0, 4)) - 1}`;
  const shown = all ? rows : rows.slice(0, 5);
  return (
    <Card>
      <CardTitle
        hint={`Comparado com a média dos 12 meses anteriores${running ? `, nos mesmos dias (1–${Number(today.slice(8, 10))})` : ''} · diferenças de 20% e 15 € ou mais`}>
        Fora do normal em {monthName(month)}
      </CardTitle>
      {rows.length === 0 && <Muted>Nada fora do normal: todas as categorias estão perto da média.</Muted>}
      <View>
        {shown.map((u, i) => (
          <InfoRow
            key={u.key}
            first={i === 0}
            title={u.label}
            detail={`Média ${formatEUR(u.avg, { decimals: false })}${u.lastYear !== null ? ` · ${ly}: ${formatEUR(u.lastYear, { decimals: false })}` : ''}`}
            amount={formatEUR(u.cents, { decimals: false })}
            badge={`${formatEUR(u.diff, { sign: true, decimals: false })}${u.pct === null ? '' : u.pct > 2 ? ` (${(u.cents / u.avg).toFixed(0)}×)` : ` (${u.diff > 0 ? '+' : '−'}${Math.abs(Math.round(u.pct * 100))}%)`}`}
            tone={u.diff > 0 ? 'up' : 'down'}
          />
        ))}
      </View>
      {rows.length > 5 && <MoreLink label={all ? 'Mostrar menos' : `Ver as ${rows.length} categorias ›`} onPress={() => setAll(!all)} />}
    </Card>
  );
}

/** Purchases up to 10 € by category, and what they come to in a year. */
export function SmallCard({ txs, index, month }: { txs: Tx[]; index: CategoryIndex; month: string }) {
  const s = useMemo(() => smallPurchases(txs, index, month, SMALL_LIMIT), [txs, index, month]);
  const [all, setAll] = useState(false);
  const shown = all ? s.rows : s.rows.slice(0, 5);
  return (
    <Card>
      <CardTitle hint={`Compras até ${formatEUR(SMALL_LIMIT, { decimals: false })} cada`}>Compras pequenas em {monthName(month)}</CardTitle>
      {s.count === 0 ? (
        <Muted>Sem compras pequenas neste mês.</Muted>
      ) : (
        <>
          <View>
            <Text style={styles.big}>{formatEUR(s.cents)}</Text>
            <Muted>
              {s.count} {s.count === 1 ? 'compra' : 'compras'} · ≈ {formatEUR(s.perYear, { decimals: false })} por ano ao ritmo dos últimos 12 meses.
            </Muted>
          </View>
          <View>
            {shown.map((r, i) => (
              <InfoRow
                key={r.key}
                first={i === 0}
                title={r.label}
                detail={`${r.count}× · média ${formatEUR(r.avg, { decimals: false })} por mês`}
                amount={formatEUR(r.cents)}
                badge={`≈ ${formatEUR(r.perYear, { decimals: false })}/ano`}
                tone="neutral"
              />
            ))}
          </View>
          {s.rows.length > 5 && <MoreLink label={all ? 'Mostrar menos' : `Ver as ${s.rows.length} categorias ›`} onPress={() => setAll(!all)} />}
        </>
      )}
    </Card>
  );
}

const CUTS = [0.1, 0.2, 0.3];

/** "What if I spent 10/20/30% less on this category" (inside the category card). */
export function WhatIf({ d, index, incomes, rootId, rootLabel, today }: { d: ExploreData; index: CategoryIndex; incomes: Income[]; rootId: string | null; rootLabel: string; today: string }) {
  const [cut, setCut] = useState<number | null>(null);
  const b = useMemo(() => whatIfBase(d, index, incomes, rootId, today), [d, index, incomes, rootId, today]);
  if (b.monthly <= 0) return null;
  const save = cut ? Math.round(b.monthly * cut) : 0;
  const rateNow = b.income > 0 ? (b.income - b.expense) / b.income : null;
  const rateNew = b.income > 0 ? (b.income - b.expense + save * b.months) / b.income : null;
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.rowTitle}>E se gastasse menos?</Text>
      <View style={styles.chips}>
        {CUTS.map((c) => (
          <Chip key={c} label={`−${c * 100}%`} selected={cut === c} onPress={() => setCut(cut === c ? null : c)} />
        ))}
      </View>
      <Text style={styles.hint} accessibilityLiveRegion="polite">
        Gasta em média {formatEUR(b.monthly, { decimals: false })} por mês em {rootLabel} (últimos {b.months} {b.months === 1 ? 'mês' : 'meses'}).
        {cut
          ? ` Com −${cut * 100}%: menos ${formatEUR(save, { decimals: false })} por mês, ${formatEUR(save * 12, { decimals: false })} por ano${
              rateNow !== null && rateNew !== null ? `; a taxa de poupança passava de ${Math.round(rateNow * 100)}% para ${Math.round(rateNew * 100)}%` : ''
            }.`
          : ''}
      </Text>
    </View>
  );
}
