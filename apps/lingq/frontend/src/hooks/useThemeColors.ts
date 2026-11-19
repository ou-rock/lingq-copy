import { useDarkMode } from './useDarkMode';
import { colors, darkColors, shadows, darkShadows } from '../styles/tokens';

/**
 * Returns the correct color set based on the current dark mode state.
 * Convenience hook so pages don't need to import both useDarkMode + tokens.
 */
export function useThemeColors() {
  const dark = useDarkMode();
  return {
    dark,
    colors: dark ? darkColors : colors,
    shadows: dark ? darkShadows : shadows,
  };
}
