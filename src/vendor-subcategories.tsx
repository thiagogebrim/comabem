import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { categories, type Category, type VendorSubcategories } from './circuito-api';
import { t } from './circuito-language';
import { styles as circuit } from './circuito-ui';
import { Button, Chip, Field, SectionHeading, color, styles as ui } from './ui';

const limit = 12;
const maxLabel = 40;
const foodSuggestions = ['Cachorro-quente', 'Hambúrguer', 'Sucos'];
const normalize = (value: string) => value.trim().replace(/\s+/g, ' ');
const sameLabel = (a: string, b: string) => a.toLocaleLowerCase('pt-BR') === b.toLocaleLowerCase('pt-BR');

export function VendorSubcategoryFields({ selected, value, onChange }: {
  selected: Category[]; value: VendorSubcategories; onChange: (value: VendorSubcategories) => void;
}) {
  if (!selected.length) return null;
  return <>
    <SectionHeading>{t('Subcategorias')}</SectionHeading>
    {selected.map(category => <SubcategoryField key={category} category={category} labels={value[category] ?? []}
      onChange={labels => onChange({ ...value, [category]: labels })} />)}
  </>;
}

function SubcategoryField({ category, labels, onChange }: {
  category: Category; labels: string[]; onChange: (labels: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const normalized = normalize(draft);
  const full = labels.length >= limit;
  const canAdd = (name: string) => !full && !!name && !labels.some(label => sameLabel(label, name));

  function add(name: string) {
    if (!canAdd(name)) return;
    onChange([...labels, name]);
    if (sameLabel(name, normalized)) setDraft('');
  }

  return <View style={styles.group}>
    <Text style={ui.label}>{t(categories[category])}</Text>
    {labels.length > 0 && <View style={circuit.row}>
      {labels.map(label => <Chip key={label} label={label} accessibilityLabel={t('Remover {0}', label)} icon="close" selected
        onPress={() => onChange(labels.filter(value => value !== label))} />)}
    </View>}
    {!full && <>
      {category === 'food' && <View style={circuit.row}>{foodSuggestions.map(tip => t(tip)).filter(canAdd).map(label =>
        <Chip key={label} label={label} icon="plus" onPress={() => add(label)} />)}</View>}
      <Field label={t('Nova subcategoria para {0}', t(categories[category]))} value={draft} maxLength={maxLabel}
        onChangeText={setDraft} returnKeyType="done" submitBehavior="submit" onSubmitEditing={() => add(normalized)} />
      <Button variant="secondary" icon="plus" disabled={!canAdd(normalized)} onPress={() => add(normalized)}>
        {t('Adicionar subcategoria')}
      </Button>
    </>}
  </View>;
}

export function VendorSubcategoryTags({ value }: { value?: VendorSubcategories }) {
  const groups = Object.entries(value ?? {}) as [Category, string[]][];
  if (!groups.length) return null;
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={ui.label}>{t('Subcategorias')}</Text>
    {groups.map(([category, labels]) => <View key={category} style={styles.group}>
      <Text style={ui.small}>{t(categories[category])}</Text>
      <View style={circuit.row}>{labels.map(label => <Text key={label} style={styles.tag}>{label}</Text>)}</View>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  tag: { backgroundColor: color.light, color: color.ink, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14 },
});
