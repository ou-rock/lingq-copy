// 三档难度梯度（设计文档 2.2）：同一份底层语料按难度切换语速与辅助标识。
// 前后端共用：服务端把 difficulty 落地为 speechRate/hints 预设，播放器据此渲染。
export const DIFFICULTIES = {
  easy: {
    label: '简单',
    speed: 0.75,
    hints: true,
    desc: '慢速 0.75× 音频 + 振假名/名词性别色标 + 选择题配对',
  },
  medium: {
    label: '中等',
    speed: 1.0,
    hints: false,
    desc: '常速 1.0× 音频 + 隐藏辅助标识 + 听写/完形填空',
  },
  hard: {
    label: '困难',
    speed: 1.2,
    hints: false,
    desc: '快读 1.2× 音频 + 无图无提示 + 自由跟读',
  },
};

export const SPEED_OPTIONS = [0.75, 1.0, 1.2];

export function difficultyPreset(difficulty) {
  return DIFFICULTIES[difficulty] || DIFFICULTIES.easy;
}

// 设置里展示用的难度选项（含当前语速/辅助状态）。
export function difficultyOptions() {
  return Object.entries(DIFFICULTIES).map(([key, d]) => ({ key, ...d }));
}
