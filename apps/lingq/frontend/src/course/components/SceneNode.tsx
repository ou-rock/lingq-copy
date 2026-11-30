// 场景渲染：scene 可以是单个 emoji，也可以是多个 emoji 组成的组合场景。
// 从 public/js/components.js 的 sceneNode() 移植为 React 组件。
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { CourseScene } from '../types';
import { coursePlateAsset, publicAsset } from '../api/api';

const curriculumImagePath = /^\/course\/images\/curriculum\/[a-z0-9][a-z0-9_-]*\.webp$/i;

export function ScenePicture({ scene, sceneImage, sceneAlt, children = scene }: CourseScene & { children?: ReactNode }) {
  const [failure, setFailure] = useState<{ image: string; original: boolean }>();
  if (!sceneImage || !curriculumImagePath.test(sceneImage)) return <>{children}</>;
  const currentFailure = failure?.image === sceneImage ? failure : undefined;
  if (currentFailure?.original) return <>{children}</>;
  const originalKey = sceneImage.replace(/^\/course/, '');
  const plate = coursePlateAsset(originalKey);
  const src = (!currentFailure && plate) || publicAsset(sceneImage, originalKey);
  return <img className="curriculum-scene-image" src={src} alt={sceneAlt || '课程场景图'}
    onError={() => setFailure({ image: sceneImage, original: Boolean(currentFailure || !plate) })} />;
}

export function SceneNode({ scene, sceneImage, sceneAlt, small = false }: CourseScene & { small?: boolean }) {
  const chars = [...String(scene || '')];
  const count = chars.length;
  const style: CSSProperties | undefined = count > 1
    ? {
        gap: '0.08em',
        fontSize: `calc(${small ? 'clamp(38px, 9vw, 58px)' : 'clamp(52px, 12vw, 84px)'} / ${count > 2 ? 1.1 : 1.25})`,
      }
    : undefined;
  return (
    <div className={`scene${small ? ' small' : ''}`} style={style}>
      <ScenePicture sceneImage={sceneImage} sceneAlt={sceneAlt}>
        {chars.map((c, i) => (
          <span key={i} style={{ display: 'inline-block' }}>{c}</span>
        ))}
      </ScenePicture>
    </div>
  );
}

export default SceneNode;
