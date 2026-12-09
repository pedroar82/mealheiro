// "Acerto de contas" linked to an expense (SPEC decision 08/12/2026):
//  * received (kind 'payback'): pick the expense it pays back and how much of it to discount;
//  * expense: the acertos received for it (it counts the rest), and the "paguei a minha parte" label.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { Button, Card, FieldLabel, Muted } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { addDays, centsToInput, formatDate, formatEUR, parseAmount } from '@/lib/format';
import { canBePaidBack, myCost } from '@/lib/shared';
import { supabase } from '@/lib/supabase';
import type { Transaction } from '@/lib/types';

const KEYS = ['transactions', 'transaction', 'spend', 'explore', 'incomes', 'recurring', 'paybacks', 'payback-candidates'];

type Expense = Pick<
  Transaction,
  'id' | 'kind' | 'date' | 'amount_cents' | 'description' | 'share_pct' | 'split_people' | 'my_cents' | 'external_key' | 'paid_back_cents'
>;
const EXPENSE_COLS = 'id, kind, date, amount_cents, description, share_pct, split_people, my_cents, external_key, paid_back_cents';

function useUpdate(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<Transaction>) => {
      const { error } = await supabase.from('transactions').update(patch).eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => KEYS.forEach((k) => qc.invalidateQueries({ queryKey: [k] })),
  });
}

/** What an expense still counts, leaving out this payback's own discount (so it can be changed). */
const roomFor = (e: Expense, own: number) => myCost(e) + own;

/** Received acerto de contas: the expense it pays back and the amount discounted from it. */
export function PaybackLink({ tx }: { tx: Transaction }) {
  const update = useUpdate(tx.id);
  const [picking, setPicking] = useState(false);
  const own = tx.payback_of_id ? (tx.payback_cents ?? 0) : 0;

  const linked = useQuery({
    queryKey: ['transaction', 'payback-of', tx.payback_of_id],
    enabled: !!tx.payback_of_id,
    queryFn: async () => (await supabase.from('transactions').select(EXPENSE_COLS).eq('id', tx.payback_of_id!).single()).data as Expense | null,
  });

  // expenses from 60 days before to 7 days after the money arrived, closest date first
  const candidates = useQuery({
    queryKey: ['payback-candidates', tx.id, tx.date],
    enabled: picking || !tx.payback_of_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('transactions')
        .select(EXPENSE_COLS)
        .eq('kind', 'expense')
        .gte('date', addDays(tx.date, -60))
        .lte('date', addDays(tx.date, 7))
        .order('date', { ascending: false })
        .limit(300);
      if (error) throw new Error(error.message);
      const day = (d: string) => Math.abs(Date.parse(d) - Date.parse(tx.date));
      return ((data ?? []) as Expense[])
        .filter((e) => canBePaidBack(e) && e.id !== tx.payback_of_id && myCost(e) > 0)
        // an expense larger than the money received is the likely one; then the closest date
        .sort((a, b) => Number(b.amount_cents > tx.amount_cents) - Number(a.amount_cents > tx.amount_cents) || day(a.date) - day(b.date));
    },
  });

  // the field follows the saved amount when it changes (linking sets a default)
  const saved = tx.payback_cents ?? tx.amount_cents;
  const [amount, setAmount] = useState(centsToInput(saved));
  const [shown, setShown] = useState(saved);
  if (shown !== saved) {
    setShown(saved);
    setAmount(centsToInput(saved));
  }

  const link = (e: Expense) => {
    setPicking(false);
    update.mutate({ payback_of_id: e.id, payback_cents: Math.min(tx.amount_cents, roomFor(e, 0)) });
  };

  const cents = parseAmount(amount);
  const max = linked.data ? Math.min(tx.amount_cents, roomFor(linked.data, own)) : tx.amount_cents;
  const amountError = cents == null || cents <= 0 ? 'Indique um montante válido, ex.: 12,50' : cents > max ? `No máximo ${formatEUR(max)}` : null;

  return (
    <Card>
      <Text style={styles.label}>Acerto de contas</Text>
      <Muted>
        Alguém a devolver a parte dele de uma conta que pagou. Não conta como receita. Escolha a despesa: o valor do acerto
        é descontado dela (só conta o que pagou de facto).
      </Muted>

      {tx.payback_of_id && linked.data && !picking && (
        <View style={styles.box}>
          <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/movimento/[id]', params: { id: linked.data!.id } })}>
            <Text style={styles.strong}>{linked.data.description ?? 'Despesa'} · {formatDate(linked.data.date)}</Text>
            <Muted>
              Pagou {formatEUR(linked.data.amount_cents)} · acertos {formatEUR(linked.data.paid_back_cents ?? 0)} · conta{' '}
              {formatEUR(myCost(linked.data))}
            </Muted>
          </Pressable>
          <FieldLabel nativeID="payback-amount">Descontar desta despesa (€)</FieldLabel>
          <View style={styles.row}>
            <TextInput
              accessibilityLabelledBy="payback-amount"
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              placeholder="0,00"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
            <Button
              label="Guardar"
              busy={update.isPending}
              onPress={() => !amountError && cents !== tx.payback_cents && update.mutate({ payback_cents: cents })}
            />
          </View>
          {amountError ? <Text style={styles.error}>{amountError}</Text> : cents! < tx.amount_cents && (
            <Muted>Os outros {formatEUR(tx.amount_cents - cents!)} do acerto não descontam nada (nem contam como receita).</Muted>
          )}
          <View style={styles.row}>
            <Button label="Mudar de despesa" variant="secondary" onPress={() => setPicking(true)} />
            <Button
              label="Desligar"
              variant="secondary"
              busy={update.isPending}
              onPress={() => update.mutate({ payback_of_id: null, payback_cents: null })}
            />
          </View>
        </View>
      )}

      {(picking || !tx.payback_of_id) && (
        <View style={styles.list}>
          <Text style={styles.strong}>De que despesa é este acerto?</Text>
          {candidates.isLoading && <Muted>A procurar despesas…</Muted>}
          {candidates.error && <Text style={styles.error}>{candidates.error.message}</Text>}
          {candidates.data?.length === 0 && <Muted>Não há despesas nos 60 dias antes (contas divididas e partilhadas não entram: já contam só a sua parte).</Muted>}
          {candidates.data?.slice(0, 15).map((e) => (
            <Pressable
              key={e.id}
              accessibilityRole="button"
              onPress={() => link(e)}
              style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}>
              <Text style={styles.optionText} numberOfLines={1}>{e.description ?? 'Despesa'}</Text>
              <Text style={styles.optionMeta}>
                {formatDate(e.date)} · {formatEUR(myCost(e))}
              </Text>
            </Pressable>
          ))}
          {picking && <Button label="Cancelar" variant="secondary" onPress={() => setPicking(false)} />}
        </View>
      )}

      <Button
        label="Afinal é uma receita"
        variant="secondary"
        busy={update.isPending}
        onPress={() => update.mutate({ kind: 'income', payback_of_id: null, payback_cents: null })}
      />
      {update.error && <Text style={styles.error}>{update.error.message}</Text>}
    </Card>
  );
}

/** Expense: acertos received for it, and the "paguei a minha parte a alguém" label. */
export function ExpensePaybacks({ tx }: { tx: Transaction }) {
  const update = useUpdate(tx.id);
  const paybacks = useQuery({
    queryKey: ['paybacks', tx.id],
    enabled: (tx.paid_back_cents ?? 0) > 0,
    queryFn: async () =>
      ((await supabase.from('transactions').select('id, date, description, amount_cents, payback_cents').eq('payback_of_id', tx.id).eq('kind', 'payback').order('date')).data ??
        []) as Pick<Transaction, 'id' | 'date' | 'description' | 'amount_cents' | 'payback_cents'>[],
  });

  return (
    <>
      {(tx.paid_back_cents ?? 0) > 0 && (
        <Card>
          <Text style={styles.label}>Acertos de contas recebidos</Text>
          <Muted>
            Pagou {formatEUR(tx.amount_cents)} · recebeu {formatEUR(tx.paid_back_cents!)} · conta {formatEUR(myCost(tx))} nos gastos
          </Muted>
          {paybacks.data?.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="link"
              onPress={() => router.push({ pathname: '/movimento/[id]', params: { id: p.id } })}
              style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}>
              <Text style={styles.optionText} numberOfLines={1}>{p.description ?? 'Acerto de contas'}</Text>
              <Text style={styles.optionMeta}>{formatDate(p.date)} · −{formatEUR(p.payback_cents ?? 0)}</Text>
            </Pressable>
          ))}
        </Card>
      )}
      {canBePaidBack(tx) && (
        <Card>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Acerto de contas (paguei a minha parte)</Text>
              <Muted>Pagou a alguém a sua parte de uma conta que essa pessoa pagou (ex.: MB Way a um amigo). Conta como gasto na categoria escolhida.</Muted>
            </View>
            <Switch
              value={!!tx.acerto}
              disabled={update.isPending}
              onValueChange={(v) => update.mutate({ acerto: v })}
              accessibilityLabel="Acerto de contas, paguei a minha parte"
            />
          </View>
          {update.error && <Text style={styles.error}>{update.error.message}</Text>}
        </Card>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 15, fontWeight: '600', color: colors.ink },
  strong: { fontSize: 14, fontWeight: '600', color: colors.ink },
  error: { color: colors.danger, fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  box: { gap: space.sm },
  list: { gap: 4 },
  input: { flex: 1, minWidth: 100, minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 14, fontSize: 16, color: colors.ink, backgroundColor: colors.card },
  option: { paddingVertical: 10, paddingHorizontal: space.sm, borderRadius: radius.sm, backgroundColor: colors.ground, gap: 2 },
  optionText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  optionMeta: { fontSize: 12, color: colors.muted },
});
