import { colors, darkColors, spacing, typography } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'default' | 'primary' | 'success' | 'warning' | 'danger';
  size?: 'sm' | 'md';
  dot?: boolean;
  dotColor?: string;
}

export default function Badge({
  children,
  variant = 'default',
  size = 'sm',
  dot = false,
  dotColor,
}: BadgeProps) {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;

  const variantStyles: Record<string, React.CSSProperties> = {
    default: { backgroundColor: c.bgTertiary, color: c.textSecondary },
    primary: { backgroundColor: c.primaryLight, color: c.primary },
    success: { backgroundColor: c.successLight, color: c.success },
    warning: { backgroundColor: c.warningLight, color: c.warning },
    danger: { backgroundColor: c.dangerLight, color: c.danger },
  };

  const sizeStyles: Record<string, React.CSSProperties> = {
    sm: { padding: `2px ${spacing.sm}`, fontSize: typography.xs },
    md: { padding: `${spacing.xs} ${spacing.md}`, fontSize: typography.sm },
  };

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        borderRadius: '999px',
        border: '1px solid currentColor',
        fontWeight: typography.semibold,
        whiteSpace: 'nowrap',
        ...variantStyles[variant],
        ...sizeStyles[size],
      }}
    >
      {dot && (
        <span
          style={{
            width: '6px',
            height: '6px',
            borderRadius: '50%',
            backgroundColor: dotColor || 'currentColor',
          }}
        />
      )}
      {children}
    </span>
  );
}
