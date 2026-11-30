// course 侧共享课程规范门面（对应旧视图里的 '../../../shared/difficulty.js' 门面）。
// 唯一事实源是 packages/shared/curriculum.js（reader / shell 同消费同一份预设）。
// 深导入 '@langrock/shared/curriculum' 而非聚合入口——聚合入口会带进 ts-fsrs
// （design W10：产物 grep 无 ts-fsrs）；类型见同目录 langrock-shared.d.ts。
export {
  DIFFICULTIES,
  SPEED_OPTIONS,
  KANA_MODES,
  TONES,
  difficultyPreset,
  difficultyOptions,
  kanaModePreset,
  kanaModeOptions,
  tonePreset,
  toneOptions,
  isBookUnit,
  isOptionalLesson,
} from '@langrock/shared/curriculum';
