import MaskedView from '@react-native-masked-view/masked-view';
import { BlurView, type BlurViewProps } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentType, ReactElement } from 'react';
import { StyleSheet, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { color } from './ui';

export type HeaderBackdropProps = {
  style: StyleProp<ViewStyle>;
  target: BlurViewProps['blurTarget'];
};

// MaskedView's legacy native-method declaration is incompatible with React 19 JSX types.
const GradientMask = MaskedView as unknown as ComponentType<ViewProps & { maskElement: ReactElement }>;

export default function HeaderBackdrop({ style, target }: HeaderBackdropProps) {
  return <GradientMask pointerEvents="none" style={style}
    maskElement={<LinearGradient style={StyleSheet.absoluteFill}
      colors={['#000', '#000', 'rgba(0, 0, 0, 0.32)', 'rgba(0, 0, 0, 0)']}
      locations={[0, 0.6, 0.86, 1]} />}>
    <BlurView blurTarget={target} blurMethod="dimezisBlurViewSdk31Plus" intensity={62} style={StyleSheet.absoluteFill} />
    <LinearGradient style={StyleSheet.absoluteFill}
      colors={[color.white, color.white, 'rgba(255, 255, 255, 0.52)', 'rgba(255, 255, 255, 0)']}
      locations={[0, 0.16, 0.58, 1]} />
  </GradientMask>;
}
