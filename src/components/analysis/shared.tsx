import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, space } from '@/constants/theme';

/** "+12%" / "−8%" (rounded), or null when there is nothing to compare with. */
export const pctText = (p: number | null, digits = 0) => {
  if (p === null || !isFinite(p)) return null;
  const v = Math.abs(p * 100).toFixed(digits).replace('.', ',');
  return `${p > 0 ? '+' : p < 0 ? '−' : ''}${v}%`;
};

export function CardTitle({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={styles.title} accessibilityRole="header">
        {children}
      </Text>
      {hint && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

/** List row: name + detail on the left, amount (+ optional tone badge) on the right. */
export function InfoRow({
  title,
  detail,
  amount,
  badge,
  tone,
  first,
  onPress,
  hint,
}: {
  title: string;
  detail?: string;
  amount?: string;
  badge?: string | null;
  tone?: 'up' | 'down' | 'neutral';
  first?: boolean;
  onPress?: () => void;
  hint?: string;
}) {
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        {detail ? <Text style={styles.hint}>{detail}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        {amount ? <Text style={styles.amount}>{amount}</Text> : null}
        {badge ? <Text style={[styles.badge, tone === 'up' ? styles.up : tone === 'down' ? styles.down : styles.neutral]}>{badge}</Text> : null}
      </View>
      {onPress && <Text style={styles.chev}>›</Text>}
    </>
  );
  const style = [styles.row, !first && styles.border];
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityHint={hint} onPress={onPress} style={({ pressed }) => [...style, pressed && { opacity: 0.6 }]}>
      {body}
    </Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}

export function MoreLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={6}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  title: { fontSize: 16, fontWeight: '600', color: colors.ink },
  hint: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  big: { fontSize: 22, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10, minHeight: 44 },
  border: { borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  amount: { fontSize: 14, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  badge: { fontSize: 12, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: 'hidden' },
  up: { backgroundColor: '#FDF3EA', color: '#9A4309' },
  down: { backgroundColor: '#E8F5EF', color: '#17785A' },
  neutral: { backgroundColor: '#EEF0F3', color: colors.ink },
  chev: { fontSize: 18, color: colors.muted },
  link: { fontSize: 14, color: colors.accent, fontWeight: '600', paddingVertical: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
