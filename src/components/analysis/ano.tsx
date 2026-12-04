import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { CardTitle, InfoRow, MoreLink, pctText, styles } from '@/components/analysis/shared';
import { PairedBars } from '@/components/charts';
import { Card, Chip, Muted } from '@/components/ui';
import { monthly, type Income } from '@/lib/analysis';
import type { CategoryIndex } from '@/lib/categories';
import type { ExploreData } from '@/lib/explore';
import { MONTHS, formatDate, formatEUR } from '@/lib/format';
import { categoriesVsLastYear, fixedCosts, shopRanking, yearPeriod, yearRows, type Tx } from '@/lib/insights';

const rate = (income: number, expense: number) => (income > 0 ? (income - expense) / income : null);
const rateText = (r: number | null) => (r === null ? 'sem receitas' : `poupança ${Math.round(r * 100)}%`);

/** Análise › Ano: year by year, months of a year, categories vs the previous year, fixed costs, shops. */
export function AnoTab({ d, incomes, index, txs, today }: { d: ExploreData; incomes: Income[]; index: CategoryIndex; txs: Tx[]; today: string }) {
  const years = useMemo(() => yearRows(d, incomes), [d, incomes]);
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const row = years.find((y) => y.year === year);

  return (
    <>
      <View style={styles.chips}>
        {years.map((y) => (
          <Chip key={y.year} label={String(y.year)} selected={year === y.year} onPress={() => setYear(y.year)} />
        ))}
      </View>

      <Card>
        <CardTitle hint="Receitas, despesas e quanto ficou de cada ano">Ano a ano</CardTitle>
        {years.length === 0 && <Muted>Sem movimentos.</Muted>}
        <View>
          {years.map((y, i) => (
            <InfoRow
              key={y.year}
              first={i === 0}
              title={`${y.year}${y.year === thisYear ? ' (até hoje)' : ''}`}
              detail={`Receitas ${formatEUR(y.income, { decimals: false })} · despesas ${formatEUR(y.expense, { decimals: false })}`}
              amount={formatEUR(y.saved, { decimals: false })}
              badge={rateText(y.rate)}
              tone={y.rate === null ? 'neutral' : y.rate >= 0 ? 'down' : 'up'}
              onPress={() => setYear(y.year)}
              hint="Mostra este ano"
            />
          ))}
        </View>
      </Card>

      {row && <MonthsCard d={d} incomes={incomes} year={year} today={today} />}
      <CategoriesCard d={d} index={index} year={year} today={today} />
      <FixedCard txs={txs} today={today} />
      <ShopsCard txs={txs} year={year} today={today} />
    </>
  );
}

function MonthsCard({ d, incomes, year, today }: { d: ExploreData; incomes: Income[]; year: number; today: string }) {
  const last = year === Number(today.slice(0, 4)) ? Number(today.slice(5, 7)) : 12;
  const keys = useMemo(() => Array.from({ length: last }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`), [year, last]);
  const rows = useMemo(() => monthly(d, incomes, keys), [d, incomes, keys]);
  const [sel, setSel] = useState<string | null>(null);
  const cur = rows.find((r) => r.key === sel) ?? rows[rows.length - 1];
  const r = cur ? rate(cur.income, cur.expense) : null;
  return (
    <Card>
      <CardTitle hint="Toque num mês para ver a taxa de poupança">Meses de {year}</CardTitle>
      <PairedBars
        pairs={rows.map((x) => ({ key: x.key, label: x.label, a: x.income, b: x.expense }))}
        selected={cur?.key ?? ''}
        onSelect={setSel}
        labels={['receitas', 'despesas']}
        label={`Receitas e despesas por mês em ${year}`}
      />
      {cur && (
        <Text style={styles.hint} accessibilityLiveRegion="polite">
          {MONTHS[Number(cur.key.slice(5, 7)) - 1]}: receitas {formatEUR(cur.income)} · despesas {formatEUR(cur.expense)} ·{' '}
          {r === null ? 'sem receitas' : `${r >= 0 ? 'poupou' : 'gastou a mais'} ${Math.abs(Math.round(r * 100))}% das receitas`}
        </Text>
      )}
    </Card>
  );
}

function CategoriesCard({ d, index, year, today }: { d: ExploreData; index: CategoryIndex; year: number; today: string }) {
  const rows = useMemo(() => categoriesVsLastYear(d, index, year, today), [d, index, year, today]);
  const [all, setAll] = useState(false);
  const p = yearPeriod(year, today);
  const shown = all ? rows : rows.slice(0, 8);
  return (
    <Card>
      <CardTitle hint={p.running ? `De 1 de janeiro até hoje, comparado com o mesmo período de ${year - 1}` : `Comparado com ${year - 1}`}>
        Categorias: {year} vs {year - 1}
      </CardTitle>
      {rows.length === 0 && <Muted>Sem despesas.</Muted>}
      <View>
        {shown.map((c, i) => (
          <InfoRow
            key={c.key}
            first={i === 0}
            title={c.label}
            detail={`${year - 1}: ${formatEUR(c.prev, { decimals: false })}${c.prev > 0 ? ` · ${pctText((c.cents - c.prev) / c.prev)}` : ''}`}
            amount={formatEUR(c.cents, { decimals: false })}
            badge={formatEUR(c.diff, { sign: true, decimals: false })}
            tone={c.diff > 0 ? 'up' : c.diff < 0 ? 'down' : 'neutral'}
          />
        ))}
      </View>
      {rows.length > 8 && <MoreLink label={all ? 'Mostrar menos' : `Ver as ${rows.length} categorias ›`} onPress={() => setAll(!all)} />}
    </Card>
  );
}

function FixedCard({ txs, today }: { txs: Tx[]; today: string }) {
  const fixed = useMemo(() => fixedCosts(txs, today), [txs, today]);
  const active = fixed.filter((f) => !f.stopped);
  const perMonth = active.reduce((s, f) => s + f.usual, 0);
  return (
    <Card>
      <CardTitle hint="Marcados como “Repete todos os meses”, ou a mesma loja/descrição em 3 dos últimos 6 meses com um valor estável">
        Custos fixos
      </CardTitle>
      {fixed.length === 0 ? (
        <Muted>Não encontrei despesas que se repitam todos os meses.</Muted>
      ) : (
        <>
          <View>
            <Text style={styles.big}>{formatEUR(perMonth, { decimals: false })} / mês</Text>
            <Muted>
              {formatEUR(perMonth * 12, { decimals: false })} por ano em {active.length} {active.length === 1 ? 'despesa fixa' : 'despesas fixas'}.
            </Muted>
          </View>
          <View>
            {fixed.map((f, i) => {
              const badge = f.stopped ? 'Parou?' : f.risePct !== null ? `Subiu ${pctText(f.risePct)?.replace('+', '')}` : f.isNew ? 'Novo' : null;
              return (
                <InfoRow
                  key={f.key}
                  first={i === 0}
                  title={f.label}
                  detail={`${formatEUR(f.perYear, { decimals: false })} por ano · última ${formatDate(f.lastDate)} (${formatEUR(f.lastCents)})`}
                  amount={formatEUR(f.usual)}
                  badge={badge}
                  tone={f.risePct !== null ? 'up' : 'neutral'}
                />
              );
            })}
          </View>
          <Muted>Pagamentos anuais (seguros, por exemplo) ainda não são detetados.</Muted>
        </>
      )}
    </Card>
  );
}

function ShopsCard({ txs, year, today }: { txs: Tx[]; year: number; today: string }) {
  const rows = useMemo(() => shopRanking(txs, year, today), [txs, year, today]);
  const [all, setAll] = useState(false);
  const p = yearPeriod(year, today);
  const shown = all ? rows : rows.slice(0, 10);
  const hasPrev = rows.some((r) => r.prev > 0); // no data for the previous year: nothing is "new"
  return (
    <Card>
      <CardTitle hint={`Total, visitas e talão médio em ${year}${p.running ? ' (até hoje)' : ''}; variação face ao mesmo período de ${year - 1}`}>
        Onde gasta
      </CardTitle>
      {rows.length === 0 && <Muted>Sem despesas neste ano.</Muted>}
      <View>
        {shown.map((s, i) => (
          <InfoRow
            key={s.key}
            first={i === 0}
            title={`${i + 1}. ${s.label}`}
            detail={`${s.visits} ${s.visits === 1 ? 'vez' : 'vezes'} · média ${formatEUR(s.avgTicket)}`}
            amount={formatEUR(s.cents, { decimals: false })}
            badge={s.change !== null ? pctText(s.change) : hasPrev ? 'Novo' : null}
            tone={s.change === null ? 'neutral' : s.change > 0 ? 'up' : 'down'}
            onPress={() => router.push({ pathname: '/explorar', params: { loja: s.label, de: p.from, ate: p.to } })}
            hint="Abre no Explorar"
          />
        ))}
      </View>
      {rows.length > 10 && <MoreLink label={all ? 'Mostrar menos' : `Ver as ${rows.length} lojas ›`} onPress={() => setAll(!all)} />}
    </Card>
  );
}
