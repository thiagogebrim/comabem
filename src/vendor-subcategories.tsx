import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { categories, type Category, type VendorSubcategories } from './circuito-api';
import { t } from './circuito-language';
import english from './circuito-en.json';
import { styles as circuit } from './circuito-ui';
import { Button, Chip, Field, SectionHeading, color, styles as ui } from './ui';

const limit = 12;
const maxLabel = 40;
const foodSuggestions = [
  { title: 'Refeições e lanches', labels: ['Cachorro-quente', 'Hambúrguer', 'Pizza', 'Sanduíches',
    'Pastéis', 'Salgados', 'Tapioca', 'Comida de rua', 'Churrasco', 'Comida regional', 'Comida vegetariana', 'Comida vegana'] },
  { title: 'Doces e padaria', labels: ['Pães', 'Bolos e tortas', 'Doces', 'Chocolates', 'Sorvetes', 'Açaí'] },
  { title: 'Bebidas', labels: ['Sucos', 'Café', 'Chás', 'Vitaminas e smoothies', 'Refrigerantes', 'Cervejas artesanais'] },
];
const foodLabels = foodSuggestions.flatMap(group => group.labels);
const translations: Record<string, string> = english;
const normalize = (value: string) => value.trim().replace(/\s+/g, ' ');
const sameLabel = (a: string, b: string) => a.toLocaleLowerCase('pt-BR') === b.toLocaleLowerCase('pt-BR');
const foodPreset = (label: string) => foodLabels.find(value => sameLabel(value, label)
  || translations[value] && sameLabel(translations[value], label));
const foodLabel = (label: string) => t(foodPreset(label) ?? label);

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

export function FoodSubcategoryFields({ labels, onChange }: {
  labels: string[]; onChange: (labels: string[]) => void;
}) {
  const full = labels.length >= limit;
  const selected = new Set(labels.map(foodPreset));
  return <View style={styles.editor}>
    <Text style={ui.body}>{t('Selecione o que seu negócio oferece ou adicione uma subcategoria.')}</Text>
    <Text accessibilityLiveRegion="polite" style={ui.small}>{t('{0} de {1} selecionadas', labels.length, limit)}</Text>
    <SubcategoryField category="food" labels={labels} onChange={onChange} showCategory={false}
      displayLabel={foodLabel} matches={(a, b) => sameLabel(a, b) || (!!foodPreset(a) && foodPreset(a) === foodPreset(b))} />
    {foodSuggestions.map(group => <View key={group.title} style={styles.group}>
      <SectionHeading>{t(group.title)}</SectionHeading>
      <View style={circuit.row}>
        {group.labels.map(preset => <Chip key={preset} label={t(preset)}
          icon={selected.has(preset) ? 'check' : 'plus'} selected={selected.has(preset)}
          disabled={full && !selected.has(preset)} onPress={() => onChange(selected.has(preset)
            ? labels.filter(label => foodPreset(label) !== preset) : [...labels, preset])} />)}
      </View>
    </View>)}
  </View>;
}

function SubcategoryField({ category, labels, onChange, showCategory = true, displayLabel = (label: string) => label, matches = sameLabel }: {
  category: Category; labels: string[]; onChange: (labels: string[]) => void;
  showCategory?: boolean; displayLabel?: (label: string) => string; matches?: (a: string, b: string) => boolean;
}) {
  const [draft, setDraft] = useState('');
  const normalized = normalize(draft);
  const full = labels.length >= limit;
  const canAdd = (name: string) => !full && !!name && !labels.some(label => matches(label, name));

  function add(name: string) {
    if (!canAdd(name)) return;
    onChange([...labels, name]);
    if (sameLabel(name, normalized)) setDraft('');
  }

  return <View style={styles.group}>
    {showCategory && <Text style={ui.label}>{t(categories[category])}</Text>}
    {labels.length > 0 && <View style={circuit.row}>
      {labels.map(label => <Chip key={label} label={displayLabel(label)} accessibilityLabel={t('Remover {0}', displayLabel(label))} icon="close" selected
        onPress={() => onChange(labels.filter(value => value !== label))} />)}
    </View>}
    {!full && <>
      <Field label={t('Nova subcategoria para {0}', t(categories[category]))} value={draft} maxLength={maxLabel}
        onChangeText={setDraft} returnKeyType="done" submitBehavior="submit" onSubmitEditing={() => add(normalized)} />
      <Button variant="secondary" icon="plus" disabled={!canAdd(normalized)} onPress={() => add(normalized)}>
        {t('Adicionar subcategoria')}
      </Button>
    </>}
  </View>;
}

export function VendorSubcategoryTags({ value }: { value?: VendorSubcategories }) {
  const groups = (Object.entries(value ?? {}) as [Category, string[]][]).filter(([, labels]) => labels.length);
  if (!groups.length) return null;
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={ui.label}>{t('Subcategorias')}</Text>
    {groups.map(([category, labels]) => <View key={category} style={styles.group}>
      <Text style={ui.small}>{t(categories[category])}</Text>
      <View style={circuit.row}>{labels.map(label => <Text key={label} style={styles.tag}>
        {category === 'food' ? foodLabel(label) : label}
      </Text>)}</View>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  editor: { gap: 12 },
  tag: { backgroundColor: color.light, color: color.ink, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14 },
});
