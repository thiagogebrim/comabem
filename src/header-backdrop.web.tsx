import { View, type ViewStyle } from 'react-native';
import type { HeaderBackdropProps } from './header-backdrop';
import { color } from './ui';

const fade = 'linear-gradient(to bottom, #000 60%, rgba(0, 0, 0, 0.32) 86%, transparent 100%)';
const glass = {
  backgroundImage: `linear-gradient(to bottom, ${color.white} 16%, rgba(255, 255, 255, 0.52) 58%, rgba(255, 255, 255, 0) 100%)`,
  backdropFilter: 'saturate(145%) blur(15px)',
  WebkitBackdropFilter: 'saturate(145%) blur(15px)',
  maskImage: fade,
  WebkitMaskImage: fade,
} satisfies ViewStyle & {
  backgroundImage: string;
  backdropFilter: string;
  WebkitBackdropFilter: string;
  maskImage: string;
  WebkitMaskImage: string;
};

export default function HeaderBackdrop({ style }: HeaderBackdropProps) {
  return <View pointerEvents="none" style={[style, glass]} />;
}
