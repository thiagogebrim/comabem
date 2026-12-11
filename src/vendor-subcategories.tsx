import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { categories, type Category, type VendorSubcategories } from './circuito-api';
import { t } from './circuito-language';
import english from './circuito-en.json';
import { categoryIcons, categoryKeys, styles as circuit } from './circuito-ui';
import { Button, Chip, Field, Icon, IconButton, Sheet, color, styles as ui, type IconName } from './ui';
import { vendorSubcategoryOptions } from './vendor-subcategory-options';

const limit = 12;
const maxLabel = 40;
const translations: Record<string, string> = english;
const normalize = (value: string) => value.trim().replace(/\s+/g, ' ');
const labelKey = (value: string) => normalize(value).toLocaleLowerCase('pt-BR');
const presets = Object.fromEntries(categoryKeys.map(category => [
  category,
  new Map(vendorSubcategoryOptions[category].flatMap(group => group.labels.flatMap(label => [
    [labelKey(label), label] as const,
    [labelKey(translations[label] ?? label), label] as const,
  ]))),
])) as Record<Category, Map<string, string>>;

function canonicalLabel(category: Category, label: string) {
  return presets[category].get(labelKey(label)) ?? normalize(label);
}

function displayLabel(category: Category, label: string) {
  const canonical = presets[category].get(labelKey(label));
  return canonical ? t(canonical) : label;
}

const searchKey = (label: string) => labelKey(label).normalize('NFD').replace(/\p{M}/gu, '');

export function ProfileCategoryMenuSheet({ selected, onSelect, subcategories, onClose }: {
  selected: Category[];
  onSelect: (category: Category, included: boolean, labels?: string[]) => void;
  subcategories?: VendorSubcategories;
  onClose: () => void;
}) {
  const [active, setActive] = useState<Category>();
  const [labels, setLabels] = useState<string[]>([]);
  const [query, setQuery] = useState('');

  function openCategory(category: Category) {
    setLabels(subcategories?.[category] ?? []);
    setQuery('');
    setActive(category);
  }

  function showCategories() {
    Keyboard.dismiss();
    setActive(undefined);
  }

  function close() {
    Keyboard.dismiss();
    onClose();
  }

  if (!active) return <Sheet title={t('Categorias')} contentKey="categories" onClose={close}
    footer={<Button icon="check" onPress={close}>{t('Concluir')}</Button>}>
    {subcategories && <Text style={ui.body}>{t('Toque em uma categoria para escolher o que você oferece.')}</Text>}
    <View style={styles.options}>
      {categoryKeys.map(category => {
        const name = t(categories[category]);
        const checked = selected.includes(category);
        const count = subcategories?.[category]?.length ?? 0;
        if (!subcategories) return <MenuOption key={category} label={name} icon={categoryIcons[category]}
          checked={checked} onPress={() => onSelect(category, !checked)} />;

        return <Pressable key={category} accessibilityRole="button" accessibilityState={{ selected: checked }}
          onPress={() => openCategory(category)} style={({ pressed }) => [
            styles.option, styles.categoryRow, checked && styles.checked, pressed && ui.pressed,
          ]}>
          <Icon name={categoryIcons[category]} size={22} />
          <View style={styles.optionLabel}>
            <Text style={ui.label}>{name}</Text>
            {checked && <Text style={ui.small}>{count === 0 ? t('Categoria adicionada')
              : count === 1 ? t('1 subcategoria') : t('{0} subcategorias', count)}</Text>}
          </View>
          {checked && <Icon name="check" size={20} />}
          <Icon name="chevron-right" size={20} tint={color.muted} />
        </Pressable>;
      })}
    </View>
  </Sheet>;

  const included = selected.includes(active);
  const selectedKey = (label: string) => labelKey(canonicalLabel(active, label));
  const chosen = new Set(labels.map(selectedKey));
  const full = labels.length >= limit;
  const filter = searchKey(query);
  const groups = vendorSubcategoryOptions[active].map(group => ({
    title: group.title,
    labels: group.labels.filter(label => !filter || [label, translations[label] ?? label]
      .some(value => searchKey(value).includes(filter))),
  })).filter(group => group.labels.length);
  const isPreset = groups.some(group => group.labels.some(label =>
    [label, translations[label] ?? label].some(value => searchKey(value) === filter)));
  const addition = normalize(query);
  const canAdd = !full && !!filter && addition.length <= maxLabel && !isPreset
    && !labels.some(label => searchKey(displayLabel(active, label)) === filter || searchKey(label) === filter);

  function apply(category: Category, include: boolean) {
    onSelect(category, include, include ? labels : undefined);
    showCategories();
  }

  return <Sheet title={t(categories[active])} contentKey={active} onClose={close} onBack={showCategories}
    controls={<View style={styles.search}>
      <View style={styles.optionLabel}>
        <Field icon="magnify" label={t('Buscar ou adicionar subcategoria')} value={query} onChangeText={setQuery}
          returnKeyType="search" />
      </View>
      {!!query && <IconButton name="close" label={t('Limpar busca')} onPress={() => setQuery('')} />}
    </View>}
    footer={<Button icon="check" onPress={() => apply(active, true)}>
      {included ? t('Salvar subcategorias') : t('Adicionar categoria')}
    </Button>}>
    <Text accessibilityLiveRegion="polite" style={ui.small}>
      {labels.length ? t('{0} de {1} selecionadas', labels.length, limit) : t('Subcategorias são opcionais.')}
    </Text>
    {!!labels.length && <View style={circuit.row}>
      {labels.map(label => {
        const name = displayLabel(active, label);
        return <Chip key={label} label={name} accessibilityLabel={t('Remover {0}', name)} icon="close" selected
          onPress={() => setLabels(current => current.filter(value => value !== label))} />;
      })}
    </View>}
    {included && !filter && <Pressable accessibilityRole="button" onPress={() => apply(active, false)}
      style={({ pressed }) => [styles.removeCategory, pressed && ui.pressed]}>
      <Text style={styles.removeLabel}>{t('Remover categoria')}</Text>
    </Pressable>}
    {!groups.length && <Text style={ui.body}>{t('Nenhuma opção encontrada.')}</Text>}
    {canAdd && <Button variant="secondary" icon="plus" onPress={() => {
      setLabels(current => [...current, addition]);
      setQuery('');
      Keyboard.dismiss();
    }}>{t('Adicionar “{0}”', addition)}</Button>}
    {full && <Text style={ui.small}>{t('Limite de subcategorias atingido. Remova uma para escolher outra.')}</Text>}
    {groups.map(group => <View key={group.title} style={styles.group}>
      <Text accessibilityRole="header" style={ui.label}>{t(group.title)}</Text>
      <View style={styles.options}>
        {group.labels.map(label => {
          const key = labelKey(label);
          const checked = chosen.has(key);
          return <MenuOption key={label} label={t(label)} checked={checked} disabled={full && !checked}
            onPress={() => setLabels(current => checked ? current.filter(value => selectedKey(value) !== key) : [...current, label])} />;
        })}
      </View>
    </View>)}
  </Sheet>;
}

function MenuOption({ label, icon, checked, disabled = false, onPress }: {
  label: string; icon?: IconName; checked: boolean; disabled?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} aria-checked={checked} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [
      styles.option, checked && styles.checked, (pressed || disabled) && ui.pressed,
    ]}>
    {icon && <Icon name={icon} size={20} />}
    <Text style={[ui.label, styles.optionLabel]}>{label}</Text>
    <Icon name={checked ? 'checkbox-marked' : 'checkbox-blank-outline'} size={20}
      tint={checked ? color.green : color.muted} />
  </Pressable>;
}

export function VendorSubcategoryTags({ value }: { value?: VendorSubcategories }) {
  const groups = categoryKeys.filter(category => value?.[category]?.length);
  if (!groups.length) return null;
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={ui.label}>{t('Subcategorias')}</Text>
    {groups.map(category => <View key={category} style={styles.group}>
      <Text style={ui.small}>{t(categories[category])}</Text>
      <View style={circuit.row}>{value?.[category]?.map(label => <Text key={label} style={styles.tag}>
        {displayLabel(category, label)}
      </Text>)}</View>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  categoryRow: { minHeight: 56 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  removeCategory: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  removeLabel: { color: color.danger, fontWeight: '700' },
  options: { gap: 2 },
  option: { minHeight: 48, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8,
    flexDirection: 'row', alignItems: 'center', gap: 10 },
  optionLabel: { flex: 1 },
  checked: { backgroundColor: color.light },
  tag: { backgroundColor: color.light, color: color.ink, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14 },
});
