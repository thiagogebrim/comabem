import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { categories, type Category, type VendorSubcategories } from './circuito-api';
import { t } from './circuito-language';
import english from './circuito-en.json';
import { categoryIcons, categoryKeys, CategoryTags, styles as circuit } from './circuito-ui';
import { Button, Chip, Field, Icon, PickerField, color, styles as ui, type IconName } from './ui';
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

export function ProfileCategoryMenu({ selected, onToggle, subcategories, onSubcategoriesChange }: {
  selected: Category[];
  onToggle: (category: Category) => void;
  subcategories?: VendorSubcategories;
  onSubcategoriesChange?: (category: Category, labels: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<Category>();
  const label = selected.length === 0 ? t('Selecionar categorias')
    : selected.length === 1 ? t('1 categoria selecionada') : t('{0} categorias selecionadas', selected.length);

  return <View style={styles.editor}>
    <PickerField icon="shape-outline" value={label} expanded={open} onPress={() => {
      setOpen(!open);
      setExpandedCategory(undefined);
    }} />
    {!open && <CategoryTags values={selected} />}
    {open && <View style={styles.menu}>
      {categoryKeys.map(category => {
        const checked = selected.includes(category);
        const labels = subcategories?.[category] ?? [];
        const expanded = expandedCategory === category;

        return <View key={category} style={styles.category}>
          <MenuOption label={t(categories[category])} icon={categoryIcons[category]} checked={checked} onPress={() => {
            if (checked && expanded) setExpandedCategory(undefined);
            onToggle(category);
          }} />
          {checked && onSubcategoriesChange && <View style={styles.submenu}>
            <PickerField icon="tag-multiple-outline"
              value={t('Subcategorias de {0}', t(categories[category])) + (labels.length ? ' (' + labels.length + ')' : '')}
              expanded={expanded} onPress={() => setExpandedCategory(expanded ? undefined : category)} />
            {expanded && <SubcategoryMenu category={category} labels={labels}
              onChange={next => onSubcategoriesChange(category, next)} />}
          </View>}
        </View>;
      })}
      <Button variant="secondary" icon="check" onPress={() => { setOpen(false); setExpandedCategory(undefined); }}>
        {t('Concluir')}
      </Button>
    </View>}
  </View>;
}

function MenuOption({ label, icon, checked, disabled = false, onPress }: {
  label: string; icon?: IconName; checked: boolean; disabled?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [
      styles.option, checked && styles.checked, (pressed || disabled) && ui.pressed,
    ]}>
    {icon && <Icon name={icon} size={20} />}
    <Text style={[ui.label, styles.optionLabel]}>{label}</Text>
    <Icon name={checked ? 'checkbox-marked' : 'checkbox-blank-outline'} size={20}
      tint={checked ? color.green : color.muted} />
  </Pressable>;
}

function SubcategoryMenu({ category, labels, onChange }: {
  category: Category; labels: string[]; onChange: (labels: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const [expandedGroup, setExpandedGroup] = useState<string>();
  const selectedKey = (label: string) => labelKey(canonicalLabel(category, label));
  const selected = new Set(labels.map(selectedKey));
  const full = labels.length >= limit;
  const addition = canonicalLabel(category, draft);
  const canAdd = !full && !!addition && !selected.has(labelKey(addition));

  function addCustom() {
    if (!canAdd) return;
    onChange([...labels, addition]);
    setDraft('');
  }

  return <View style={styles.editor}>
    <Text accessibilityLiveRegion="polite" style={ui.small}>{t('{0} de {1} selecionadas', labels.length, limit)}</Text>
    {!!labels.length && <View style={circuit.row}>
      {labels.map(label => {
        const name = displayLabel(category, label);
        return <Chip key={label} label={name} accessibilityLabel={t('Remover {0}', name)} icon="close" selected
          onPress={() => onChange(labels.filter(value => value !== label))} />;
      })}
    </View>}
    {vendorSubcategoryOptions[category].map(group => {
      const expanded = group.title === expandedGroup;
      return <View key={group.title} style={styles.group}>
        <PickerField icon="format-list-bulleted" value={t(group.title)} expanded={expanded}
          onPress={() => setExpandedGroup(expanded ? undefined : group.title)} />
        {expanded && <View style={styles.options}>
          {group.labels.map(label => {
            const key = labelKey(label);
            const checked = selected.has(key);
            return <MenuOption key={label} label={t(label)} checked={checked} disabled={full && !checked}
              onPress={() => onChange(checked ? labels.filter(value => selectedKey(value) !== key) : [...labels, label])} />;
          })}
        </View>}
      </View>;
    })}
    {full ? <Text style={ui.small}>{t('Limite de subcategorias atingido. Remova uma para escolher outra.')}</Text> : <>
      <Field label={t('Nova subcategoria para {0}', t(categories[category]))} value={draft} maxLength={maxLabel}
        onChangeText={setDraft} returnKeyType="done" submitBehavior="submit" onSubmitEditing={addCustom} />
      <Button variant="secondary" icon="plus" disabled={!canAdd} onPress={addCustom}>{t('Adicionar subcategoria')}</Button>
    </>}
  </View>;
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
  editor: { gap: 12 },
  menu: { borderWidth: 1, borderColor: color.border, borderRadius: 16, padding: 8, gap: 4 },
  category: { gap: 6 },
  submenu: { marginLeft: 12, paddingLeft: 10, paddingBottom: 8, borderLeftWidth: 2, borderColor: color.border, gap: 8 },
  options: { gap: 2 },
  option: { minHeight: 48, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8,
    flexDirection: 'row', alignItems: 'center', gap: 10 },
  optionLabel: { flex: 1 },
  checked: { backgroundColor: color.light },
  tag: { backgroundColor: color.light, color: color.ink, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14 },
});
