import { t } from './circuito-language';
import MaterialCommunityIcons from './icons';
import { MapScrollView } from './map-gestures';
import { Children, useState } from 'react';
import type { ComponentProps, ComponentRef, ReactNode, Ref } from 'react';
import {
  ActivityIndicator, Image, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions,
  type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { photoUri } from './model';

export const color = {
  paper: '#F7F7F7', white: '#FFFFFF', green: '#D94312', ink: '#171717', muted: '#737373',
  border: '#E8E8E8', light: '#FFF0E8', orange: '#FF5A1F', danger: '#C73732',
  dangerSurface: '#FFF0EF', goldInk: '#966500', goldSurface: '#FFF5D8', brandCream: '#FFF0E8',
  surface: '#FAFAFA', surfaceStrong: '#EFEFEF', focus: '#D94312',
};

export const layout = {
  compactWidth: 520,
  pagePadding: 16,
  compactPagePadding: 8,
  compactSurfacePadding: 12,
} as const;

export function useCompactLayout() {
  return useWindowDimensions().width < layout.compactWidth;
}

export function TwoColumnGrid({ children }: { children: ReactNode }) {
  const items = Children.toArray(children);
  const rows = [];
  for (let index = 0; index < items.length; index += 2) {
    rows.push(<View key={index} style={styles.gridRow}>
      <View style={styles.gridColumn}>{items[index]}</View>
      <View style={styles.gridColumn}>{items[index + 1]}</View>
    </View>);
  }
  return <View style={styles.grid}>{rows}</View>;
}

const socialStyles = {
  instagram: { icon: 'instagram', ink: '#9A2457', surface: '#FCE8F1' },
  whatsapp: { icon: 'whatsapp', ink: '#146447', surface: '#E4F5EB' },
} as const;
type Social = keyof typeof socialStyles;

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];
export function Icon({ name, size = 22, tint = color.green }: { name: IconName; size?: number; tint?: string }) {
  return <MaterialCommunityIcons name={name} size={size} color={tint} allowFontScaling={false} aria-hidden />;
}

export function Button({ children, onPress, icon, social, variant = 'primary', disabled = false, busy = false, incomplete = false, style }:
  { children: ReactNode; onPress: () => void; icon?: IconName; social?: Social; variant?: 'primary' | 'secondary' | 'soft' | 'danger';
    disabled?: boolean; busy?: boolean; incomplete?: boolean; style?: StyleProp<ViewStyle> }) {
  const primary = variant === 'primary';
  const brand = social ? socialStyles[social] : undefined;
  const variantTint = { primary: color.white, secondary: color.green, soft: '#A93813', danger: color.danger }[variant];
  const tint = incomplete || primary ? color.white : brand?.ink ?? variantTint;
  const buttonIcon = brand?.icon ?? icon;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [styles.button, variant === 'secondary' && styles.secondaryButton,
        variant === 'soft' && { backgroundColor: color.light, borderColor: color.light },
        variant === 'danger' && styles.dangerButton, primary && styles.primary, brand && {
        backgroundColor: primary ? brand.ink : brand.surface,
        borderColor: primary ? brand.ink : brand.surface,
      }, incomplete && { backgroundColor: color.danger, borderColor: color.danger, shadowColor: color.danger }, style, (pressed || disabled || busy) && styles.pressed]}>
      {busy ? <ActivityIndicator color={tint} /> : buttonIcon ? <Icon name={buttonIcon} size={20} tint={tint} /> : null}
      <Text style={[styles.buttonText, { color: tint }]}>{children}</Text>
    </Pressable>
  );
}

export function IconButton({ name, label, onPress, disabled = false, busy = false }: {
  name: IconName; label: string; onPress: () => void; disabled?: boolean; busy?: boolean;
}) {
  const blocked = disabled || busy;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: blocked, busy }}
      disabled={blocked} onPress={onPress}
      style={({ pressed }) => [styles.iconButton, (pressed || blocked) && styles.pressed]}>
      {busy ? <ActivityIndicator color={color.green} /> : <Icon name={name} />}
    </Pressable>
  );
}

export function Chip({ label, accessibilityLabel, icon, selected, tone, disabled = false, onPress, onRemove }: {
  label: string; accessibilityLabel?: string; icon?: IconName; selected?: boolean; tone?: 'gold'; disabled?: boolean;
  onPress: () => void; onRemove?: () => void;
}) {
  const isGold = tone === 'gold' && !selected;
  const tint = selected ? color.white : isGold ? color.goldInk : color.green;
  const surface = [styles.chip, isGold && styles.goldChip, selected && styles.selectedChip];
  const contents = <>
    {icon && <Icon name={icon} size={16} tint={tint} />}
    <Text style={[styles.chipText, isGold && styles.goldChipText, selected && styles.selectedChipText,
      !!onRemove && styles.removableChipText]}>{label}</Text>
  </>;
  if (onRemove) return <View style={[surface, styles.removableChip]}>
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} aria-pressed={selected} disabled={disabled}
      onPress={onPress} style={({ pressed }) => [styles.removableChipAction, (pressed || disabled) && styles.pressed]}>
      {contents}
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Remover {0}', label)} disabled={disabled} onPress={onRemove}
      style={({ pressed }) => [styles.chipRemove, (pressed || disabled) && styles.pressed]}>
      <Icon name="close" size={16} tint={tint} />
    </Pressable>
  </View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} aria-pressed={selected} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [surface, (pressed || disabled) && styles.pressed]}>
      {contents}
    </Pressable>
  );
}

export function Field({ label, multiline, style, inputRef, hint, error, social, icon, prefix, onFocus, onBlur, placeholder, inputPlaceholder, ...props }: TextInputProps & {
  label: string; inputRef?: Ref<ComponentRef<typeof TextInput>>; hint?: string; error?: string; social?: Social;
  icon?: IconName; prefix?: string; inputPlaceholder?: string;
}) {
  const brand = social ? socialStyles[social] : undefined;
  const [focused, setFocused] = useState(false);
  const leadingIcon = brand?.icon ?? icon;
  return <View style={styles.field}>
    <View style={[styles.inputFrame, prefix && styles.inputFrameWithPrefix, focused && styles.inlineFocused, error && styles.inputError]}>
      {prefix && <Text accessible={false} style={styles.inputPrefix}>{prefix}</Text>}
      <TextInput {...props} ref={inputRef} accessibilityLabel={label} accessibilityHint={error || props.accessibilityHint || placeholder}
        placeholder={inputPlaceholder ?? label} placeholderTextColor={brand?.ink ?? color.muted} multiline={multiline}
        onFocus={event => { setFocused(true); onFocus?.(event); }} onBlur={event => { setFocused(false); onBlur?.(event); }}
        style={[styles.inlineInput, leadingIcon && styles.inputWithIcon, prefix && styles.inputAfterPrefix,
          multiline && styles.inlineMultiline, styles.fieldWithoutOutline, style]} />
      {leadingIcon && <View pointerEvents="none" style={[styles.inputIcon, multiline && styles.multilineInputIcon]}>
        <Icon name={leadingIcon} size={21} tint={brand?.ink ?? color.green} />
      </View>}
    </View>
    {hint && <Text style={styles.small}>{hint}</Text>}
    <ErrorText>{error}</ErrorText>
  </View>;
}

export function PickerField({ value, icon, onPress, disabled = false, expanded }: {
  value: string; icon: IconName; onPress: () => void; disabled?: boolean; expanded?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, expanded }}
    aria-expanded={expanded} disabled={disabled} onPress={onPress}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [styles.inlineField, styles.fieldWithoutOutline, focused && styles.inlineFocused, (pressed || disabled) && styles.pressed]}>
    <Icon name={icon} size={21} />
    <Text style={styles.pickerValue}>{value}</Text>
    {!disabled && <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} />}
  </Pressable>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <Text accessibilityRole="alert" style={styles.error}>{children}</Text> : null;
}

export function Empty({ title, body, icon = 'storefront-outline' }: { title: string; body: string; icon?: IconName }) {
  const compact = useCompactLayout();
  return <View style={[styles.empty, compact && styles.compactSurface]}>
    <Icon name={icon} size={31} />
    <Text style={styles.emptyTitle}>{title}</Text>
    <Text style={[styles.body, { textAlign: 'center' }]}>{body}</Text>
  </View>;
}

export function Avatar({ photo, name, size = 44, onPress }: {
  photo?: string | null; name?: string | null; size?: number; onPress?: () => void;
}) {
  const shape = { width: size, height: size, borderRadius: size / 2 };
  const portrait = photo ? <Image accessibilityLabel={name ? t('Foto de perfil de ') + name : t('Foto de perfil')}
    source={{ uri: photoUri(photo) }} accessibilityIgnoresInvertColors resizeMode="cover" style={[styles.avatar, shape]} />
    : <View style={[styles.avatar, shape]}><Icon name="storefront-outline" size={size / 2} /></View>;
  return onPress ? <Pressable accessibilityRole="button"
    accessibilityLabel={name ? t('Abrir perfil de ') + name : t('Abrir perfil do negócio')} onPress={onPress}
    style={({ pressed }) => pressed && styles.pressed}>{portrait}</Pressable> : portrait;
}

export function Sheet({ title, children, onClose, onBack, controls, footer, contentKey }: {
  title: string; children: ReactNode; onClose: () => void;
  controls?: ReactNode; footer?: ReactNode; contentKey?: string;
  onBack?: () => void;
}) {
  const horizontalPadding = useCompactLayout() && styles.compactSurface;
  return (
    <Modal visible animationType="slide" onRequestClose={onBack ?? onClose} presentationStyle="pageSheet">
      <SafeAreaView style={styles.sheet}>
        <View style={styles.sheetHandle} />
        <View style={[styles.sheetHeader, horizontalPadding]}>
          {onBack && <IconButton name="arrow-left" label={t('Voltar')} onPress={onBack} />}
          <Text accessibilityRole="header" style={[styles.sectionTitle, { flex: 1 }]}>{title}</Text>
          <IconButton name="close" label={t('Fechar')} onPress={onClose} />
        </View>
        <MapScrollView key={contentKey} keyboardShouldPersistTaps={controls ? 'always' : 'handled'}
          stickyHeaderIndices={controls ? [0] : undefined}
          contentContainerStyle={!controls && [styles.sheetBody, horizontalPadding]}>
          {controls ? <View style={styles.sheetStickyHeader}>
            <View style={[styles.sheetControls, horizontalPadding]}>{controls}</View>
          </View> : null}
          {controls ? <View style={[styles.sheetBody, horizontalPadding]}>{children}</View> : children}
        </MapScrollView>
        {footer && <View style={[styles.sheetFooter, horizontalPadding]}>{footer}</View>}
      </SafeAreaView>
    </Modal>
  );
}

export function SectionHeading({ children }: { children?: ReactNode }) {
  return <View style={{ borderTopWidth: 1, borderTopColor: color.border, paddingTop: 20, marginTop: 14, marginBottom: children ? 6 : 0 }}>
    {children && <Text accessibilityRole="header" style={styles.sectionTitle}>{children}</Text>}
  </View>;
}

export const styles = StyleSheet.create({
  grid: { gap: 12 },
  gridRow: { flexDirection: 'row', gap: 12 },
  gridColumn: { flex: 1, minWidth: 0 },
  compactSurface: { paddingHorizontal: layout.compactSurfacePadding },
  body: { color: color.muted, fontSize: 16, lineHeight: 24 },
  heading: { color: color.ink, fontSize: 32, lineHeight: 38, letterSpacing: -1.1, fontWeight: '800' },
  sectionTitle: { color: color.ink, fontSize: 21, lineHeight: 27, letterSpacing: -0.45, fontWeight: '800' },
  small: { color: color.muted, fontSize: 13, lineHeight: 19 },
  pressed: { opacity: 0.68 },
  button: { borderColor: 'transparent', borderWidth: 1, borderRadius: 26, minHeight: 50, paddingHorizontal: 17, paddingVertical: 11,
    flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: color.white },
  primary: { backgroundColor: color.green, borderColor: color.green, shadowColor: color.green, shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1, shadowRadius: 7, elevation: 2 },
  secondaryButton: { backgroundColor: color.white, borderColor: color.border },
  dangerButton: { backgroundColor: color.dangerSurface, borderColor: '#F2C8C2' },
  buttonText: { fontSize: 16, fontWeight: '700', flexShrink: 1, textAlign: 'center', letterSpacing: -0.1 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
    borderColor: color.border, borderWidth: 0, borderRadius: 22, backgroundColor: color.white,
    shadowColor: color.ink, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 5, elevation: 1 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 13, paddingVertical: 8,
    minHeight: 40, borderRadius: 20, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  selectedChip: { backgroundColor: color.green, borderColor: color.green,
    shadowColor: color.green, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 5, elevation: 1 },
  chipText: { color: color.green, fontSize: 13, fontWeight: '700' },
  removableChip: { paddingHorizontal: 0, paddingVertical: 0, gap: 0, borderRadius: 24, maxWidth: '100%' },
  removableChipAction: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: 5, minHeight: 44, paddingLeft: 12 },
  removableChipText: { flexShrink: 1, paddingVertical: 6 },
  chipRemove: { width: 44, minHeight: 44, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  selectedChipText: { color: color.white },
  goldChip: { backgroundColor: color.goldSurface, borderColor: color.goldSurface },
  goldChipText: { color: color.goldInk },
  field: { gap: 6 },
  inlineField: { flexDirection: 'row', gap: 11, alignItems: 'center', minHeight: 54, paddingHorizontal: 14,
    paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: color.border, backgroundColor: color.white },
  inputFrame: { borderRadius: 16, borderWidth: 1, borderColor: color.border, backgroundColor: color.white },
  inputFrameWithPrefix: { flexDirection: 'row', alignItems: 'center' },
  inputPrefix: { paddingLeft: 14, color: color.green, fontSize: 16, fontWeight: '700' },
  inputAfterPrefix: { flex: 1, minWidth: 0, paddingLeft: 9 },
  inputIcon: { position: 'absolute', top: 0, bottom: 0, left: 14, justifyContent: 'center' },
  multilineInputIcon: { top: 10, bottom: undefined },
  // A focus-only shadow changes native stacking under Fabric and can make iOS drop focus.
  inlineFocused: { borderColor: color.focus },
  pickerValue: { flex: 1, color: color.ink, fontSize: 16 },
  fieldWithoutOutline: { ...Platform.select({ web: { outlineWidth: 0, outlineColor: 'transparent' } }) },
  inlineInput: { color: color.ink, fontSize: 16, lineHeight: 23, minHeight: 52, paddingHorizontal: 14, paddingVertical: 7, borderWidth: 0 },
  inputWithIcon: { paddingLeft: 46 },
  inlineMultiline: { minHeight: 100, paddingVertical: 9, textAlignVertical: 'top' },
  label: { color: color.ink, fontSize: 14, fontWeight: '700' },
  inputError: { borderColor: color.danger },
  error: { color: color.danger, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  empty: { alignItems: 'center', gap: 9, paddingHorizontal: 28, paddingVertical: 28, borderWidth: 1, borderColor: color.border, borderRadius: 22, backgroundColor: color.white,
    shadowColor: color.ink, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 12, elevation: 1 },
  emptyTitle: { color: color.ink, fontWeight: '800', fontSize: 18, textAlign: 'center' },
  avatar: { backgroundColor: color.light, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: color.border },
  sheet: { flex: 1, backgroundColor: color.white },
  sheetHandle: { width: 42, height: 5, borderRadius: 3, backgroundColor: color.surfaceStrong, alignSelf: 'center', marginTop: 8 },
  sheetHeader: { width: '100%', maxWidth: 580, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20,
    paddingVertical: 14, borderBottomWidth: 1, borderColor: color.border },
  sheetControls: { width: '100%', maxWidth: 580, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 12, gap: 8 },
  sheetStickyHeader: { backgroundColor: color.white },
  sheetFooter: { width: '100%', maxWidth: 580, alignSelf: 'center', paddingHorizontal: 20, paddingVertical: 14, backgroundColor: color.white,
    borderTopWidth: 1, borderColor: color.border },
  sheetBody: { paddingHorizontal: 20, paddingTop: 20, gap: 14, paddingBottom: 38, width: '100%', maxWidth: 580, alignSelf: 'center' },
});

