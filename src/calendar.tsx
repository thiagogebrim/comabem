import { displayDate, getLanguage, locale, t } from './circuito-language';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, color, IconButton, PickerField, Sheet, styles as ui } from './ui';

const weeks = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const isoDate = (day: Date) => day.toISOString().slice(0, 10);

export function addDays(date: string, days: number) {
  const utc = new Date(date + 'T00:00:00Z');
  utc.setUTCDate(utc.getUTCDate() + days);
  return isoDate(utc);
}

export function DateField({ label, value, min, max, optional, locked, selectImmediately, onChange }:
  { label: string; value: string; min: string; max?: string; optional?: boolean; locked?: boolean;
    selectImmediately?: boolean; onChange: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  return <View style={ui.field}>
    <PickerField icon={locked ? 'lock-outline' : 'calendar-blank-outline'} disabled={locked} onPress={() => setOpen(true)}
      value={value ? displayDate(value) + ' · ' + label : t('Escolher {0}', label.toLocaleLowerCase(locale()))} />
    {open && <Calendar label={label} value={value} min={min} max={max} optional={optional} selectImmediately={selectImmediately}
      onClose={() => setOpen(false)}
      onChange={date => { onChange(date); setOpen(false); }} />}
  </View>;
}

function Calendar({ label, value, min, max, optional, selectImmediately, onChange, onClose }:
  { label: string; value: string; min: string; max?: string; optional?: boolean; selectImmediately?: boolean;
    onChange: (date: string) => void; onClose: () => void }) {
  const [picked, setPicked] = useState(value);
  const [month, setMonth] = useState(() => new Date((value || min).slice(0, 7) + '-01T00:00:00Z'));
  const startDay = month.getUTCDay();
  const year = month.getUTCFullYear();
  const index = month.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  const currentMonth = isoDate(month).slice(0, 7);
  const previousAllowed = currentMonth > min.slice(0, 7);
  const nextAllowed = !max || currentMonth < max.slice(0, 7);
  const monthName = new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const weekdays = getLanguage() === 'en' ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'] : weeks;
  function move(amount: number) { setMonth(new Date(Date.UTC(year, index + amount, 1))); }
  return <Sheet title={label} onClose={onClose} footer={!selectImmediately &&
    <Button disabled={!picked || picked < min || (!!max && picked > max)} onPress={() => onChange(picked)}>{t('Confirmar data')}</Button>
  }>
    <View style={styles.month}>
      <IconButton name="chevron-left" label={t('Mês anterior')} disabled={!previousAllowed} onPress={() => move(-1)} />
      <Text style={ui.sectionTitle}>{monthName.format(month)}</Text>
      <IconButton name="chevron-right" label={t('Próximo mês')} disabled={!nextAllowed} onPress={() => move(1)} />
    </View>
    <View style={styles.grid}>
      {weekdays.map((name, day) => <Text key={day} style={styles.weekday}>{name}</Text>)}
      {Array.from({ length: startDay }, (_, day) => <View key={'empty-' + day} style={styles.cell} />)}
      {Array.from({ length: lastDay }, (_, n) => {
        const date = isoDate(new Date(Date.UTC(year, index, n + 1)));
        const disabled = date < min || (!!max && date > max);
        return <Pressable key={date} accessibilityRole="button" accessibilityLabel={displayDate(date)}
          accessibilityState={{ selected: picked === date, disabled }} disabled={disabled}
          onPress={() => selectImmediately ? onChange(date) : setPicked(date)}
          style={[styles.cell, picked === date && styles.selected, disabled && styles.disabled]}>
          <Text style={{ color: picked === date ? color.white : color.ink }}>{n + 1}</Text>
        </Pressable>;
      })}
    </View>
    {optional && <Button variant="secondary" onPress={() => onChange('')}>{t('Limpar data')}</Button>}
  </Sheet>;
}

const styles = StyleSheet.create({
  month: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  weekday: { width: '14.2857%', textAlign: 'center', marginBottom: 8, color: color.muted, fontWeight: '700' },
  cell: { width: '14.2857%', minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  selected: { backgroundColor: color.green },
  disabled: { opacity: 0.35 },
});

