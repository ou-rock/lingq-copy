import { colors, darkColors } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';

interface ProgressRingProps {
  progress: number; // 0-100
  size?: number;
  strokeWidth?: number;
  color?: string;
  bgColor?: string;
  showLabel?: boolean;
}

export default function ProgressRing({
  progress,
  size = 40,
  strokeWidth = 4,
  color,
  bgColor,
  showLabel = true,
}: ProgressRingProps) {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const resolvedColor = color ?? c.success;
  const resolvedBgColor = bgColor ?? c.bgTertiary;

  const roundedProgress = Math.round(progress);
  const normalizedRadius = (size - strokeWidth) / 2;
  const circumference = normalizedRadius * 2 * Math.PI;
  const strokeDashoffset = circumference - (roundedProgress / 100) * circumference;

  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        {/* Background circle */}
        <circle
          stroke={resolvedBgColor}
          fill="none"
          strokeWidth={strokeWidth}
          r={normalizedRadius}
          cx={size / 2}
          cy={size / 2}
        />
        {/* Progress circle */}
        <circle
          stroke={resolvedColor}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          r={normalizedRadius}
          cx={size / 2}
          cy={size / 2}
          style={{
            strokeDasharray: `${circumference} ${circumference}`,
            strokeDashoffset,
            transition: 'stroke-dashoffset 0.3s ease',
          }}
        />
      </svg>
      {showLabel && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: size < 40 ? '9px' : '11px',
            fontWeight: '600',
            color: c.textSecondary,
          }}
        >
          {roundedProgress}%
        </div>
      )}
    </div>
  );
}
