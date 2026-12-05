import { Pressable, StyleSheet, Text, View } from 'react-native';
import { categories, type Category } from './circuito-api';
import { t } from './circuito-language';
import { categoryIcons, categoryKeys } from './circuito-ui';
import { color, Icon, styles as ui, TwoColumnGrid } from './ui';

const surfaces: Record<Category, string> = {
  food: '#FADDE3', retail: '#DCE9FF', crafts: '#FFE2C6', music: '#E9DDF5',
  entertainment: '#E1EBCF', clothing: '#DDEAF7', other: '#D8EEE8',
};

export function CategoryTiles({ choose, clear, selected }: {
  choose: (category: Category) => void;
  clear?: () => void;
  selected?: Category;
}) {
  const choices: readonly (Category | 'all')[] = clear ? ['all', ...categoryKeys] : categoryKeys;
  return <TwoColumnGrid>{choices.map(key => {
    const all = key === 'all';
    const active = all ? !selected : key === selected;
    return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
      onPress={() => all ? clear?.() : choose(key)}
      style={({ pressed }) => [styles.tile, { backgroundColor: all ? color.surfaceStrong : surfaces[key] },
        active && styles.selected, pressed && ui.pressed]}>
      <View style={styles.icon}>
        <Icon name={active ? 'check' : all ? 'shape-outline' : categoryIcons[key]} size={30} tint={color.ink} />
      </View>
      <Text style={styles.label}>{t(all ? 'Todas as categorias' : categories[key])}</Text>
    </Pressable>;
  })}</TwoColumnGrid>;
}

const styles = StyleSheet.create({
  tile: { flex: 1, minHeight: 138, borderRadius: 22, padding: 14, gap: 12, justifyContent: 'space-between',
    borderWidth: 2, borderColor: 'transparent' },
  selected: { borderColor: color.green },
  icon: { width: 48, height: 48, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.72)',
    alignItems: 'center', justifyContent: 'center' },
  label: { color: color.ink, fontSize: 16, lineHeight: 20, fontWeight: '800' },
});
