import { colors, darkColors, spacing, radius, shadows, darkShadows, transitions } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';

interface CardProps {
  children: React.ReactNode;
  hover?: boolean;
  padding?: 'sm' | 'md' | 'lg';
  style?: React.CSSProperties;
  onClick?: () => void;
  className?: string;
}

export default function Card({
  children,
  hover = false,
  padding = 'md',
  style: customStyle,
  onClick,
  className,
}: CardProps) {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const s = dark ? darkShadows : shadows;

  const paddingMap = {
    sm: spacing.md,
    md: spacing.xl,
    lg: spacing['2xl'],
  };

  return (
    <div
      className={className}
      data-ui-card=""
      onClick={onClick}
      style={{
        backgroundColor: c.bgPrimary,
        border: `2px solid ${c.border}`,
        borderRadius: radius.lg,
        padding: paddingMap[padding],
        transition: `all ${transitions.normal}`,
        cursor: onClick ? 'pointer' : 'default',
        ...(hover ? { boxShadow: s.sm } : {}),
        ...customStyle,
      }}
      onMouseEnter={(e) => {
        if (hover) {
          e.currentTarget.style.boxShadow = s.hover;
          e.currentTarget.style.borderColor = c.borderHover;
          e.currentTarget.style.transform = 'translateY(-2px)';
        }
      }}
      onMouseLeave={(e) => {
        if (hover) {
          e.currentTarget.style.boxShadow = s.sm;
          e.currentTarget.style.borderColor = c.border;
          e.currentTarget.style.transform = 'translateY(0)';
        }
      }}
    >
      {children}
    </div>
  );
}
