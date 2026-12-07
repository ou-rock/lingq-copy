// 每日目标圆环：从 components.js 的 goalRing() 移植。
// 圆环复用 reader 的 components/ui/ProgressRing（零改动 import，design W8）；
// 文案标签沿用旧 goalRing 的「done / goal 课」结构（.ring-label 绝对定位叠层）。
import ProgressRing from '../../components/ui/ProgressRing';

export function GoalRing({ done, goal }: { done: number; goal: number }) {
  const pct = goal > 0 ? Math.min(1, done / goal) : 0;
  return (
    <div className="ring">
      <ProgressRing progress={pct * 100} size={140} strokeWidth={10} color="var(--accent)" bgColor="#EDE9F8" showLabel={false} />
      <div className="ring-label">
        <b>{done}</b>
        <small>{`/ ${goal} 课`}</small>
      </div>
    </div>
  );
}

export default GoalRing;
