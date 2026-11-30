import { colors, darkColors, spacing, radius, typography, transitions, shadows, darkShadows } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';

interface ButtonProps {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  type?: 'button' | 'submit';
  style?: React.CSSProperties;
  className?: string;
}

export default function Button({
  children,
  onClick,
  variant = 'primary',
  size = 'md',
  disabled = false,
  type = 'button',
  style: customStyle,
  className,
}: ButtonProps) {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const s = dark ? darkShadows : shadows;

  const baseStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    border: '2px solid transparent',
    borderRadius: radius.md,
    cursor: disabled ? 'not-allowed' : 'pointer',
    fontWeight: typography.bold,
    transition: `all ${transitions.fast}`,
    opacity: disabled ? 0.5 : 1,
    whiteSpace: 'nowrap',
  };

  const sizeStyles: Record<string, React.CSSProperties> = {
    sm: { padding: `${spacing.xs} ${spacing.md}`, fontSize: typography.sm },
    md: { padding: `${spacing.sm} ${spacing.lg}`, fontSize: typography.base },
    lg: { padding: `${spacing.md} ${spacing.xl}`, fontSize: typography.md },
  };

  const variantStyles: Record<string, React.CSSProperties> = {
    primary: {
      backgroundColor: 'var(--lr-ink)',
      color: 'var(--lr-inverse)',
      boxShadow: s.sm,
    },
    secondary: {
      backgroundColor: c.bgPrimary,
      color: c.textPrimary,
      border: `2px solid ${c.textPrimary}`,
    },
    ghost: {
      backgroundColor: 'transparent',
      color: c.textSecondary,
    },
    danger: {
      backgroundColor: c.dangerLight,
      color: c.danger,
    },
  };

  return (
    <button
      className={className}
      data-ui-button={variant}
      type={type}
      onClick={onClick}
      disabled={disabled}
      style={{
        ...baseStyle,
        ...sizeStyles[size],
        ...variantStyles[variant],
        ...customStyle,
      }}
    >
      {children}
    </button>
  );
}
