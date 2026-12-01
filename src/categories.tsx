import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { categories, standardCategories, subcategories, type StandardCategory } from './model';
import { color, Icon, styles as ui } from './ui';

export function CategoryFields({ label, optional, category, subcategory, categoryLocked, subcategoryLocked, onChange }: {
  label: string; optional?: boolean; category?: StandardCategory; subcategory?: string;
  categoryLocked?: boolean; subcategoryLocked?: boolean;
  onChange: (category?: StandardCategory, subcategory?: string) => void;
}) {
  const [open, setOpen] = useState<'category' | 'subcategory'>();
  return <View style={styles.fields}>
    <Dropdown label={label} locked={categoryLocked} open={open === 'category'} onToggle={() => setOpen(open === 'category' ? undefined : 'category')}
      value={category} options={standardCategories.map(item => [item, categories[item].label])}
      empty={optional ? 'Nenhuma categoria' : undefined}
      onPick={value => { setOpen(undefined); onChange(value as StandardCategory | undefined, value === category ? subcategory : undefined); }} />
    {category && <Dropdown label="Subcategoria (opcional)" locked={subcategoryLocked} open={open === 'subcategory'}
      onToggle={() => setOpen(open === 'subcategory' ? undefined : 'subcategory')}
      value={subcategory} options={Object.entries(subcategories[category])} empty="Todas as subcategorias"
      onPick={value => { setOpen(undefined); onChange(category, value); }} />}
  </View>;
}

function Dropdown({ label, open, onToggle, value, options, empty, locked, onPick }: {
  label: string; open: boolean; onToggle: () => void; value?: string;
  options: [string, string][]; empty?: string; locked?: boolean; onPick: (value?: string) => void;
}) {
  return <View style={ui.field}>
    <Text style={ui.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: !locked && open, disabled: locked }}
      disabled={locked} onPress={onToggle} style={[styles.control, locked && styles.locked]}>
      <Text style={ui.body}>{options.find(([key]) => key === value)?.[1] ?? 'Selecione'}</Text>
      <Icon name={locked ? 'lock-outline' : open ? 'chevron-up' : 'chevron-down'} size={19} />
    </Pressable>
    {!locked && open && <View style={styles.options}>
      {empty && <Option label={empty} selected={!value} onPress={() => onPick()} />}
      {options.map(([key, text]) => <Option key={key} label={text} selected={key === value} onPress={() => onPick(key)} />)}
    </View>}
  </View>;
}

function Option({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={onPress} style={styles.option}>
    <Text style={[ui.body, { flex: 1 }]}>{label}</Text>
    {selected && <Icon name="check" size={18} />}
  </Pressable>;
}

const styles = StyleSheet.create({
  fields: { gap: 13 },
  control: { ...ui.input, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  locked: { backgroundColor: color.light },
  options: { backgroundColor: color.white, borderWidth: 1, borderColor: color.border, borderRadius: 12 },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center' },
});

