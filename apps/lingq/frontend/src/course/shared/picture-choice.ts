import revisions from './picture-choice-revisions.json';
import type { Lesson } from '../types';

interface Revision {
  pictureIndex: number;
  instruction: string;
  options: string[];
}

const rows: Record<string, Revision> = revisions;

export function revisedPictureChoices(lesson: Lesson): Lesson {
  if (!lesson.screens) return lesson;
  const screens = lesson.screens.map((screen, index) => {
    const row = rows[lesson.id + ':' + index];
    if (!row || screen.type !== 'choice' || screen.sceneImage) return screen;
    const picture = screen.options?.[row.pictureIndex];
    if (!picture?.sceneImage) return screen;
    return {
      ...screen,
      scene: picture.scene, sceneImage: picture.sceneImage, sceneAlt: picture.sceneAlt,
      prompt: {kind: 'text', text: row.instruction},
      options: row.options.map(text => ({ text })),
    };
  });
  return { ...lesson, screens };
}
