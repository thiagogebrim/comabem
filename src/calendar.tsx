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

export function addCalendarMonths(date: string, months: number) {
  const utc = new Date(date + 'T00:00:00Z');
  const day = utc.getUTCDate();
  utc.setUTCMonth(utc.getUTCMonth() + months, 1);
  const lastDay = new Date(Date.UTC(utc.getUTCFullYear(), utc.getUTCMonth() + 1, 0)).getUTCDate();
  utc.setUTCDate(Math.min(day, lastDay));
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

export const maxCustomDates = 60;

export function MultiDateField({ value, min, unavailable, onChange }:
  { value: string[]; min: string; unavailable?: string[]; onChange: (dates: string[]) => void }) {
  const [picked, setPicked] = useState<string[] | null>(null);
  const label = value.length ? t('Editar datas ({0})', value.length) : t('Selecionar datas');
  return <View style={ui.field}>
    <PickerField icon="calendar-blank-outline" value={label} onPress={() => setPicked(value)} />
    {picked && <Sheet title={t('Selecionar datas')} onClose={() => setPicked(null)} footer={
      <Button onPress={() => { onChange([...picked].sort()); setPicked(null); }}>{t('Concluir')}</Button>
    }>
      <Text style={ui.body}>{t('Toque nas datas em que a feira vai acontecer.')}</Text>
      <CalendarDays min={min} picked={picked} unavailable={unavailable} multiple
        onPick={date => setPicked(current => current?.includes(date)
          ? current.filter(day => day !== date) : [...(current ?? []), date])} />
      <Text style={ui.small} accessibilityLiveRegion="polite" aria-live="polite">
        {picked.length === 1 ? t('1 data selecionada') : t('{0} datas selecionadas', picked.length)}
      </Text>
      {picked.length === maxCustomDates && <Text style={ui.small}>{t('Escolha até {0} datas.', maxCustomDates)}</Text>}
    </Sheet>}
  </View>;
}

function Calendar({ label, value, min, max, optional, selectImmediately, onChange, onClose }:
  { label: string; value: string; min: string; max?: string; optional?: boolean;
    selectImmediately?: boolean; onChange: (date: string) => void; onClose: () => void }) {
  const [picked, setPicked] = useState(value);
  return <Sheet title={label} onClose={onClose} footer={!selectImmediately &&
    <Button disabled={!picked || picked < min || (!!max && picked > max)} onPress={() => onChange(picked)}>{t('Confirmar data')}</Button>
  }>
    <CalendarDays min={min} max={max} picked={picked ? [picked] : []}
      onPick={selectImmediately ? onChange : setPicked} />
    {optional && <Button variant="secondary" onPress={() => onChange('')}>{t('Limpar data')}</Button>}
  </Sheet>;
}

function CalendarDays({ min, max, picked, unavailable, multiple = false, onPick }:
  { min: string; max?: string; picked: string[]; unavailable?: string[]; multiple?: boolean; onPick: (date: string) => void }) {
  const [month, setMonth] = useState(() => new Date((picked[0] || min).slice(0, 7) + '-01T00:00:00Z'));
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
  return <>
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
        const checked = picked.includes(date);
        const disabled = date < min || (!!max && date > max) || !!unavailable?.includes(date)
          || (multiple && !checked && picked.length >= maxCustomDates);
        return <Pressable key={date} accessibilityRole={multiple ? 'checkbox' : 'button'} accessibilityLabel={displayDate(date)}
          accessibilityState={multiple ? { checked, disabled } : { selected: checked, disabled }}
          aria-checked={multiple ? checked : undefined} disabled={disabled} onPress={() => onPick(date)}
          style={[styles.cell, checked && styles.selected, disabled && styles.disabled]}>
          <Text style={{ color: checked ? color.white : color.ink }}>{n + 1}</Text>
        </Pressable>;
      })}
    </View>
  </>;
}

const styles = StyleSheet.create({
  month: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  weekday: { width: '14.2857%', textAlign: 'center', marginBottom: 8, color: color.muted, fontWeight: '700' },
  cell: { width: '14.2857%', minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  selected: { backgroundColor: color.green },
  disabled: { opacity: 0.35 },
});

