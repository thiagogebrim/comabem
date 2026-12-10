import { Pressable, StyleSheet, Text, View } from 'react-native';
import { addDays, DateField, maxCustomDates, MultiDateField } from './calendar';
import type { MarketDate, MarketScheduleInput, Schedule } from './circuito-api';
import { displayDate, getLanguage, locale, t } from './circuito-language';
import { time, validTime } from './circuito-ui';
import { Chip, color, Field, Icon, SectionHeading, styles as ui } from './ui';

export type MarketScheduleDraft = {
  mode: MarketScheduleInput['mode'];
  day: string;
  firstDay: string;
  lastDay: string;
  weekdays: number[];
  customDays: string[];
  starts: string;
  ends: string;
};

const modes = [
  { id: 'weekly', label: 'Semanal', icon: 'calendar-sync' },
  { id: 'custom', label: 'Dias personalizados', icon: 'calendar-plus' },
] as const;
const weekDays = () => getLanguage() === 'en' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  : ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const toggled = (days: number[], day: number) => days.includes(day) ? days.filter(value => value !== day) : [...days, day];

export function marketScheduleDraft(minimumDay: string, schedule?: Schedule | null, date?: MarketDate, dates: MarketDate[] = []): MarketScheduleDraft {
  const custom = schedule?.frequency === 'custom' || schedule?.frequency === 'once';
  const weekly = !!schedule && (!schedule.frequency || schedule.frequency === 'weekly');
  return {
    mode: custom ? 'custom' : 'weekly',
    day: date?.day ?? minimumDay,
    firstDay: weekly ? schedule.first_day : minimumDay,
    lastDay: weekly ? schedule.last_day ?? '' : '',
    weekdays: weekly ? schedule.weekdays : [6],
    customDays: custom ? dates.filter(item => item.day >= minimumDay && !item.canceled && !item.ended
      && (schedule.frequency === 'once' ? item.day === schedule.first_day : item.custom_selected))
      .map(item => item.day).sort() : [],
    starts: time(date?.starts ?? schedule?.starts) || '09:00',
    ends: time(date?.ends ?? schedule?.ends) || '17:00',
  };
}

export function marketScheduleInput(draft: MarketScheduleDraft): MarketScheduleInput {
  const times = { starts: draft.starts, ends: draft.ends };
  if (draft.mode === 'custom') return { ...times, mode: 'custom', days: draft.customDays };
  return { ...times, mode: 'weekly', first_day: draft.firstDay, last_day: draft.lastDay || null, weekdays: draft.weekdays };
}

export function marketScheduleError(draft: MarketScheduleDraft, minimumDay: string, existingFirstDay?: string, singleDate = false) {
  const { mode, day, firstDay, lastDay, weekdays, customDays, starts, ends } = draft;
  if (!validTime(starts) || !validTime(ends)) return t('Use o formato HH:MM para os horários. Exemplo: 09:00.');
  if (starts >= ends) return t('O horário de término precisa ser depois do início.');
  if (singleDate) return !day || day < minimumDay ? t('Escolha uma data para o evento a partir de hoje.') : '';
  if (mode === 'custom') {
    if (!customDays.length || customDays.some(day => day < minimumDay)) return t('Selecione datas a partir de hoje.');
    return customDays.length > maxCustomDates ? t('Escolha até {0} datas.', maxCustomDates) : '';
  }
  if (!firstDay || (firstDay < minimumDay && firstDay !== existingFirstDay)) return t('Escolha uma data inicial a partir de hoje.');
  if (!weekdays.length) return t('Selecione pelo menos um dia da semana.');
  if (lastDay && (lastDay < firstDay || lastDay < minimumDay || lastDay > addDays(firstDay, 365))) {
    return t('A data final deve estar até 365 dias após a data inicial.');
  }
  if (!lastDay) return '';
  for (let candidate = firstDay; candidate <= lastDay; candidate = addDays(candidate, 1)) {
    const date = new Date(candidate + 'T00:00:00Z');
    if (weekdays.includes(date.getUTCDay())) return '';
  }
  return t('O período precisa incluir pelo menos um dos dias selecionados.');
}

export function MarketScheduleFields({ draft, change, minimumDay, chooseMode = true, schedule, unavailableDays }: {
  draft: MarketScheduleDraft; change: (values: Partial<MarketScheduleDraft>) => void; minimumDay: string;
  chooseMode?: boolean; schedule?: Schedule | null; unavailableDays?: string[];
}) {
  const { mode, firstDay, lastDay, weekdays, customDays } = draft;
  const hasRecurringSchedule = !!schedule && schedule.frequency !== 'once' && schedule.frequency !== 'custom';
  const startDay = firstDay > minimumDay ? firstDay : minimumDay;
  return <>
    {chooseMode && <>
      <Text style={ui.body}>{t('Apenas um tipo de agenda pode ficar ativo. Escolha o tipo que deseja salvar.')}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('Frequência da feira')} style={styles.modes}>
        {modes.map(option => {
          const selected = option.id === mode;
          return <Pressable key={option.id} accessibilityRole="radio" accessibilityState={{ checked: selected }} aria-checked={selected}
            onPress={() => change({ mode: option.id })}
            style={({ pressed }) => [styles.mode, selected && styles.activeMode, pressed && ui.pressed]}>
            <Icon name={option.icon} size={22} tint={selected ? color.green : color.muted} />
            <Text style={[styles.modeLabel, selected && styles.activeLabel]}>{t(option.label)}</Text>
          </Pressable>;
        })}
      </View>
      {schedule?.frequency === 'monthly' && <Text style={ui.small}>
        {t('Esta feira tem uma agenda mensal. Ao salvar, você a substituirá pelo tipo selecionado.')}
      </Text>}
    </>}
    {!chooseMode ? <DateField label={t('Data da feira')} min={minimumDay} value={draft.day} onChange={day => change({ day })} />
      : mode === 'custom' ? <>
        <MultiDateField value={customDays} min={minimumDay} unavailable={unavailableDays}
          onChange={customDays => change({ customDays })} />
        {hasRecurringSchedule && <Text style={ui.small}>
          {t('Ao salvar dias personalizados, a agenda recorrente será encerrada.')}
        </Text>}
      </> : <>
      <DateField label={t('Primeira data')} min={minimumDay} value={firstDay} onChange={day => change({ firstDay: day })} />
      <DateField label={t('Última data (opcional)')} optional min={startDay}
        max={firstDay ? addDays(firstDay, 365) : undefined} value={lastDay} onChange={day => change({ lastDay: day })} />
      {!lastDay && <Text style={ui.small}>{t('Sem data de término. A agenda é renovada automaticamente para os próximos 3 meses.')}</Text>}
      <SectionHeading>{t('Dias da semana')}</SectionHeading>
      <View style={styles.weekdays}>{weekDays().map((name, index) => <Chip key={index} label={name}
        selected={weekdays.includes(index)} onPress={() => change({ weekdays: toggled(weekdays, index) })} />)}</View>
    </>}
    {chooseMode && schedule && <Text style={ui.small}>{t('Datas com vagas e alterações individuais são mantidas. Edite essas datas no perfil da feira.')}</Text>}
    <SectionHeading>{t('Horários')}</SectionHeading>
    <Field icon="clock-outline" label={t('Início (HH:MM)')} value={draft.starts} onChangeText={starts => change({ starts })} maxLength={5} />
    <Field icon="clock-outline" label={t('Fim (HH:MM)')} value={draft.ends} onChangeText={ends => change({ ends })} maxLength={5} />
    {chooseMode && <View style={styles.summary}>
      <Text accessibilityRole="header" style={ui.label}>{t('Resumo da agenda')}</Text>
      <MarketScheduleSummary draft={draft} live />
    </View>}
  </>;
}

function selectedScheduleDays({ mode, weekdays, customDays }: MarketScheduleDraft) {
  if (mode === 'custom') return customDays.map(displayDate).join(', ');
  const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'long', timeZone: 'UTC' });
  return weekDays().flatMap((_, index) => weekdays.includes(index)
    ? [weekday.format(new Date(Date.UTC(2024, 0, 7 + index)))] : []).join(', ');
}

export function MarketScheduleSummary({ draft, live = false }: { draft: MarketScheduleDraft; live?: boolean }) {
  const { mode, firstDay, lastDay, starts, ends } = draft;
  const label = modes.find(option => option.id === mode)?.label ?? 'Agenda da feira';
  const days = selectedScheduleDays(draft) || t('Nenhum dia selecionado');
  const liveRegion = live ? 'polite' : undefined;
  return <>
    <Text accessibilityLiveRegion={liveRegion} aria-live={liveRegion} style={ui.body}>
      <Text style={ui.label}>{t(label)}</Text>{'\n'}{days}
    </Text>
    {mode === 'weekly' && <Text style={ui.small}>{t('A partir de') + ' '}{displayDate(firstDay)}
      {lastDay ? t(' até ') + displayDate(lastDay) : t(' · sem data de término')}</Text>}
    {validTime(starts) && validTime(ends) && starts < ends && <Text style={ui.small}>{starts}–{ends}</Text>}
  </>;
}

const styles = StyleSheet.create({
  modes: { flexDirection: 'row', gap: 8 },
  mode: {
    alignItems: 'center', justifyContent: 'center', flex: 1, minWidth: 0, minHeight: 70,
    borderRadius: 16, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface, padding: 8, gap: 5,
  },
  activeMode: { backgroundColor: color.light, borderColor: color.green },
  modeLabel: { color: color.ink, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  activeLabel: { color: color.green },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  summary: { backgroundColor: color.surface, borderColor: color.border, borderWidth: 1, borderRadius: 16, padding: 16, gap: 6 },
});
