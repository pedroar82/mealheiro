import { useState } from 'react';
import { Platform, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { CategoryPicker } from '@/components/category-picker';
import { SplitControl, type Split } from '@/components/split-control';
import { Button, Chip, FieldLabel, Segmented } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { addDays, centsToInput, formatDate, parseAmount, parseDate, todayISO } from '@/lib/format';
import { useAccounts, useCategories } from '@/lib/queries';
import { describe, type Place } from '@/lib/receipt';
import { canSplit } from '@/lib/shared';
import type { Transaction, TransactionInput } from '@/lib/types';

type Props = {
  initial?: Transaction;
  busy?: boolean;
  submitLabel: string;
  onSubmit: (input: TransactionInput, place: Place) => void;
  initialPlace?: Place; // shop of the movement being edited
  lines?: { total_cents: number; consumed: boolean }[]; // receipt items of the movement being edited
};

/** 'HH:MM' from what the user typed ('9:05', '09h05', '0905'); undefined = invalid, null = empty. */
function parseTime(text: string): string | null | undefined {
  const t = text.trim();
  if (!t) return null;
  const m = t.match(/^(\d{1,2})\s*[:hH.]?\s*(\d{2})$/);
  if (!m || +m[1] > 23 || +m[2] > 59) return undefined;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

export function TransactionForm({ initial, initialPlace, busy, submitLabel, onSubmit, lines }: Props) {
  const { index } = useCategories();
  const accounts = useAccounts();

  const [kind, setKind] = useState<'expense' | 'income'>(initial?.kind === 'income' ? 'income' : 'expense');
  const [amount, setAmount] = useState(initial ? centsToInput(initial.amount_cents) : '');
  const [dateText, setDateText] = useState(formatDate(initial?.date ?? todayISO()));
  const [categoryId, setCategoryId] = useState<string | null>(initial?.category_id ?? null);
  const [accountId, setAccountId] = useState<string | null>(initial?.account_id ?? null);
  const [description, setDescription] = useState(initial?.description ?? '');
  const [timeText, setTimeText] = useState(initial?.time?.slice(0, 5) ?? '');
  const [merchantName, setMerchantName] = useState(initialPlace?.merchantName ?? '');
  const [nif, setNif] = useState(initialPlace?.nif ?? '');
  const [storeName, setStoreName] = useState(initialPlace?.storeName ?? '');
  const [locality, setLocality] = useState(initialPlace?.locality ?? '');
  const [address, setAddress] = useState(initialPlace?.address ?? '');
  const [recurring, setRecurring] = useState(initial?.recurring ?? false);
  const [split, setSplit] = useState<Split>({ people: initial?.split_people ?? 1, mode: initial?.split_mode ?? 'equal' });
  const [tried, setTried] = useState(false);

  // Default account for new entries: the bank account (card payments are the common case).
  const defaultAccountId = accounts.data?.find((a) => a.type === 'bank')?.id ?? accounts.data?.[0]?.id ?? null;
  const effectiveAccountId = accountId ?? (initial ? null : defaultAccountId);

  const cents = parseAmount(amount);
  const splittable = kind === 'expense' && canSplit(index, categoryId);
  const splitOn = splittable && split.people > 1;
  const date = parseDate(dateText);
  const time = parseTime(timeText);
  const nifClean = nif.replace(/\s/g, '');
  const nifOk = !nifClean || /^\d{9}$/.test(nifClean);
  // a shop needs its company: the branch name alone is used as the company name
  const placeMerchant = merchantName.trim() || storeName.trim();
  const today = todayISO();

  const changeKind = (k: 'expense' | 'income') => {
    if (k === kind) return;
    setKind(k);
    setCategoryId(null); // categories are per kind
  };

  const submit = () => {
    setTried(true);
    if (!cents || !date || time === undefined || !nifOk) return;
    const place: Place = {
      merchantName: placeMerchant,
      nif: nifClean || null,
      storeName: storeName.trim() || null,
      address: address.trim() || null,
      locality: locality.trim() || null,
    };
    onSubmit({
      kind,
      amount_cents: cents,
      date,
      time,
      category_id: categoryId,
      account_id: effectiveAccountId,
      // no description typed: the shop's name (as for receipts)
      description: description.trim() || describe(placeMerchant, place.storeName) || null,
      recurring,
      split_people: splitOn ? split.people : null,
      split_mode: splitOn ? split.mode : null,
    }, place);
  };

  return (
    <View style={styles.form}>
      <Segmented
        options={[
          { value: 'expense', label: 'Despesa' },
          { value: 'income', label: 'Receita' },
        ]}
        value={kind}
        onChange={changeKind}
      />

      <View style={styles.field}>
        <FieldLabel nativeID="amount-label">Montante (€)</FieldLabel>
        <TextInput
          accessibilityLabelledBy="amount-label"
          value={amount}
          onChangeText={setAmount}
          placeholder="0,00"
          placeholderTextColor={colors.muted}
          keyboardType="decimal-pad"
          style={[styles.input, styles.amount, kind === 'income' && { color: colors.income }]}
          autoFocus={!initial && Platform.OS !== 'web'}
        />
        {tried && !cents && <Text style={styles.error}>Indique um montante válido, ex.: 12,50</Text>}
      </View>

      <View style={styles.field}>
        <FieldLabel nativeID="date-label">Data</FieldLabel>
        <View style={styles.row}>
          <Chip label="Hoje" selected={date === today} onPress={() => setDateText(formatDate(today))} />
          <Chip label="Ontem" selected={date === addDays(today, -1)} onPress={() => setDateText(formatDate(addDays(today, -1)))} />
          <TextInput
            accessibilityLabelledBy="date-label"
            value={dateText}
            onChangeText={setDateText}
            placeholder="dd/mm/aaaa"
            placeholderTextColor={colors.muted}
            keyboardType="numbers-and-punctuation"
            style={[styles.input, styles.dateInput]}
          />
          <TextInput
            accessibilityLabel="Hora (opcional)"
            value={timeText}
            onChangeText={setTimeText}
            placeholder="hh:mm"
            placeholderTextColor={colors.muted}
            keyboardType="numbers-and-punctuation"
            style={[styles.input, styles.timeInput]}
          />
        </View>
        {tried && !date && <Text style={styles.error}>Data inválida. Use dd/mm/aaaa.</Text>}
        {tried && time === undefined && <Text style={styles.error}>Hora inválida. Use hh:mm, ex.: 18:42</Text>}
      </View>

      <View style={styles.field}>
        <FieldLabel>Categoria</FieldLabel>
        <CategoryPicker index={index} kind={kind} value={categoryId} onChange={setCategoryId} />
      </View>

      {splittable && <SplitControl value={split} onChange={setSplit} amountCents={cents} lines={lines} />}

      <View style={styles.field}>
        <FieldLabel nativeID="desc-label">Descrição</FieldLabel>
        <TextInput
          accessibilityLabelledBy="desc-label"
          value={description}
          onChangeText={setDescription}
          placeholder={kind === 'expense' ? 'ex.: Café pastelaria' : 'ex.: Salário novembro'}
          placeholderTextColor={colors.muted}
          style={styles.input}
        />
      </View>

      <View style={styles.field}>
        <FieldLabel nativeID="merchant-label">{kind === 'expense' ? 'Comerciante' : 'Entidade'}</FieldLabel>
        <TextInput
          accessibilityLabelledBy="merchant-label"
          value={merchantName}
          onChangeText={setMerchantName}
          placeholder={kind === 'expense' ? 'ex.: Continente' : 'ex.: Empresa, Lda'}
          placeholderTextColor={colors.muted}
          style={styles.input}
        />
      </View>

      <View style={styles.field}>
        <FieldLabel nativeID="nif-label">NIF</FieldLabel>
        <TextInput
          accessibilityLabelledBy="nif-label"
          value={nif}
          onChangeText={setNif}
          placeholder="9 dígitos (opcional)"
          placeholderTextColor={colors.muted}
          keyboardType="number-pad"
          maxLength={11}
          style={styles.input}
        />
        {tried && !nifOk && <Text style={styles.error}>O NIF tem 9 dígitos.</Text>}
      </View>

      <View style={styles.field}>
        <FieldLabel nativeID="store-label">Loja</FieldLabel>
        <TextInput
          accessibilityLabelledBy="store-label"
          value={storeName}
          onChangeText={setStoreName}
          placeholder="ex.: Continente Colombo"
          placeholderTextColor={colors.muted}
          style={styles.input}
        />
      </View>

      <View style={styles.field}>
        <FieldLabel nativeID="locality-label">Localidade</FieldLabel>
        <TextInput
          accessibilityLabelledBy="locality-label"
          value={locality}
          onChangeText={setLocality}
          placeholder="ex.: Lisboa"
          placeholderTextColor={colors.muted}
          style={styles.input}
        />
      </View>

      <View style={styles.field}>
        <FieldLabel nativeID="address-label">Morada</FieldLabel>
        <TextInput
          accessibilityLabelledBy="address-label"
          value={address}
          onChangeText={setAddress}
          placeholder="ex.: Av. Lusíada, 1500-392 Lisboa"
          placeholderTextColor={colors.muted}
          style={styles.input}
        />
        {!storeName.trim() && (locality.trim() || address.trim()) ? (
          <Text style={styles.hint}>A localidade e a morada ficam guardadas na loja: indique também o nome da loja.</Text>
        ) : null}
      </View>

      <View style={styles.field}>
        <FieldLabel>Conta</FieldLabel>
        <View style={styles.row}>
          {(accounts.data ?? []).map((a) => (
            <Chip key={a.id} label={a.name} selected={effectiveAccountId === a.id} onPress={() => setAccountId(a.id)} />
          ))}
        </View>
      </View>

      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Repete todos os meses</Text>
        <Switch value={recurring} onValueChange={setRecurring} accessibilityLabel="Repete todos os meses" />
      </View>

      <Button label={submitLabel} onPress={submit} busy={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.lg },
  field: { gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 14, fontSize: 16, color: colors.ink, backgroundColor: colors.card },
  amount: { fontSize: 32, fontWeight: '700', minHeight: 64 },
  dateInput: { flexGrow: 1, minWidth: 140 },
  timeInput: { width: 90 },
  hint: { color: colors.muted, fontSize: 13 },
  error: { color: colors.danger, fontSize: 13 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  switchLabel: { fontSize: 15, color: colors.ink },
});
