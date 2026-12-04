import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { CardTitle, InfoRow, MoreLink, pctText, styles } from '@/components/analysis/shared';
import { Card, Chip, Muted, Segmented } from '@/components/ui';
import { space } from '@/constants/theme';
import type { ExploreData } from '@/lib/explore';
import { MONTHS_SHORT, formatEUR } from '@/lib/format';
import { cheaperBrands, inflation, storeComparison, type InflationSpan } from '@/lib/insights';

const MIN_COMMON = 3;
const monthYear = (iso: string) => `${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Análise › Poupar: store comparison, personal inflation, cheaper brands (all from the user's own receipts). */
export function PouparTab({ d, today }: { d: ExploreData; today: string }) {
  return (
    <>
      <StoresCard d={d} today={today} />
      <InflationCard d={d} today={today} />
      <BrandsCard d={d} today={today} />
    </>
  );
}

function StoresCard({ d, today }: { d: ExploreData; today: string }) {
  const [mode, setMode] = useState<'generic' | 'brand'>('generic');
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const c = useMemo(() => storeComparison(d, today, mode === 'brand'), [d, today, mode]);
  // pairs with a single product say little: listed only under "Ver todas"
  const main = c.pairs.filter((p) => p.common >= MIN_COMMON);
  const pairs = all || !main.length ? c.pairs : main.slice(0, 4);

  return (
    <Card>
      <CardTitle hint="Últimos 12 meses · preço por kg, litro ou unidade, dos seus talões">Comparar lojas</CardTitle>
      <Segmented
        options={[
          { value: 'generic', label: 'Mesmo produto' },
          { value: 'brand', label: 'Mesma marca' },
        ]}
        value={mode}
        onChange={(v) => (setMode(v), setOpen(null))}
      />
      {c.pairs.length === 0 ? (
        <Muted>Ainda não há produtos comprados em mais de uma loja nos últimos 12 meses.</Muted>
      ) : (
        <>
          <View>
            <Text style={styles.big}>{formatEUR(c.saving)}</Text>
            <Muted>
              poupava nos últimos 12 meses se tivesse comprado cada produto na loja onde lhe saiu mais barato ({c.products}{' '}
              {c.products === 1 ? 'produto comprado' : 'produtos comprados'} em mais de uma loja).
            </Muted>
          </View>
          <View>
            {pairs.map((p, i) => {
              const k = `${p.cheaper}|${p.dearer}`;
              const isOpen = open === k;
              return (
                <View key={k}>
                  <InfoRow
                    first={i === 0}
                    title={`${p.cheaper} vs ${p.dearer}`}
                    detail={`${p.common} ${p.common === 1 ? 'produto' : 'produtos'} em comum`}
                    badge={p.pct >= 0.005 ? `${p.cheaper} ${pctText(p.pct)?.replace('+', '')} mais barato` : 'Preços iguais'}
                    tone={p.pct >= 0.005 ? 'down' : 'neutral'}
                    onPress={() => setOpen(isOpen ? null : k)}
                    hint={isOpen ? 'Esconde os produtos' : 'Mostra os produtos'}
                  />
                  {isOpen && (
                    <View style={{ paddingLeft: space.md, paddingBottom: space.sm }}>
                      {p.items.map((it, j) => {
                        const diff = it.dearPrice > 0 ? it.cheapPrice / it.dearPrice - 1 : 0;
                        return (
                          <InfoRow
                            key={it.key}
                            first={j === 0}
                            title={it.name}
                            detail={`${p.cheaper} ${formatEUR(it.cheapPrice)} · ${p.dearer} ${formatEUR(it.dearPrice)} ${it.basisLabel}`}
                            badge={Math.abs(diff) >= 0.005 ? pctText(diff) : '='}
                            tone={diff <= -0.005 ? 'down' : diff >= 0.005 ? 'up' : 'neutral'}
                          />
                        );
                      })}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
          {c.pairs.length > pairs.length || all ? (
            <MoreLink label={all ? 'Mostrar menos' : `Ver as ${c.pairs.length} comparações ›`} onPress={() => setAll(!all)} />
          ) : null}
          <Muted>
            A percentagem pesa cada produto pelo que gasta nele. São médias de 12 meses: uma loja onde comprou sobretudo há
            um ano pode parecer mais barata do que é hoje.
          </Muted>
        </>
      )}
    </Card>
  );
}

const SPANS: { value: InflationSpan; label: string }[] = [
  { value: 12, label: 'Há 1 ano' },
  { value: 24, label: 'Há 2 anos' },
  { value: 'ever', label: 'Desde o início' },
];

function InflationCard({ d, today }: { d: ExploreData; today: string }) {
  const [span, setSpan] = useState<InflationSpan>(12);
  const inf = useMemo(() => inflation(d, today, span), [d, today, span]);
  return (
    <Card>
      <CardTitle hint="Os mesmos produtos e marcas que comprou nas duas alturas, pesados pelo que gasta em cada um">A sua inflação</CardTitle>
      <View style={styles.chips}>
        {SPANS.map((s) => (
          <Chip key={String(s.value)} label={s.label} selected={span === s.value} onPress={() => setSpan(s.value)} />
        ))}
      </View>
      {!inf ? (
        <Muted>Não há produtos comprados nessa altura e também nos últimos 3 meses.</Muted>
      ) : (
        <>
          <View>
            <Text style={styles.big}>{pctText(inf.pct, 1)}</Text>
            <Muted>
              O seu cabaz {inf.pct >= 0 ? 'subiu' : 'desceu'} {pctText(Math.abs(inf.pct), 1)?.replace('+', '')}: preços de {monthYear(inf.baseFrom)}–
              {monthYear(inf.baseTo)} vs os últimos 3 meses, em {inf.products} {inf.products === 1 ? 'produto' : 'produtos'}.
            </Muted>
          </View>
          {inf.up.length > 0 && (
            <View>
              <Text style={styles.rowTitle}>Subiram mais</Text>
              {inf.up.map((c, i) => (
                <InfoRow key={c.key} first={i === 0} title={c.name} detail={`${formatEUR(c.before)} → ${formatEUR(c.after)} ${c.basisLabel}`} badge={pctText(c.pct)} tone="up" />
              ))}
            </View>
          )}
          {inf.down.length > 0 && (
            <View>
              <Text style={styles.rowTitle}>Desceram</Text>
              {inf.down.map((c, i) => (
                <InfoRow key={c.key} first={i === 0} title={c.name} detail={`${formatEUR(c.before)} → ${formatEUR(c.after)} ${c.basisLabel}`} badge={pctText(c.pct)} tone="down" />
              ))}
            </View>
          )}
        </>
      )}
    </Card>
  );
}

function BrandsCard({ d, today }: { d: ExploreData; today: string }) {
  const swaps = useMemo(() => cheaperBrands(d, today), [d, today]);
  const [all, setAll] = useState(false);
  const shown = all ? swaps : swaps.slice(0, 10);
  const total = swaps.reduce((s, x) => s + x.saving, 0);
  return (
    <Card>
      <CardTitle hint="Últimos 12 meses · só marcas que já comprou (não há catálogo das lojas)">Marcas mais baratas</CardTitle>
      {swaps.length === 0 ? (
        <Muted>Não encontrei produtos em que tenha comprado uma marca mais cara e outra mais barata.</Muted>
      ) : (
        <>
          <View>
            <Text style={styles.big}>{formatEUR(total)}</Text>
            <Muted>poupava nos últimos 12 meses trocando para a marca mais barata que já comprou.</Muted>
          </View>
          <View>
            {shown.map((s, i) => (
              <InfoRow
                key={s.key}
                first={i === 0}
                title={s.product}
                detail={`${s.brand} ${formatEUR(s.price)} → ${s.cheaper} ${formatEUR(s.cheaperPrice)} ${s.basisLabel}`}
                amount={`−${formatEUR(s.saving)}`}
              />
            ))}
          </View>
          {swaps.length > 10 && <MoreLink label={all ? 'Mostrar menos' : `Ver as ${swaps.length} sugestões ›`} onPress={() => setAll(!all)} />}
        </>
      )}
    </Card>
  );
}
