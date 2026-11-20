// 字幕句子 → SRT 转换：把 Immerso 的 [{text,start,duration}] 转成 LingQ
// 导入管线原生支持的 SRT 格式（保留毫秒级时间戳，阅读器可逐句定位发音）。

function pad(n, width = 2) {
  return String(Math.floor(n)).padStart(width, '0');
}

export function srtTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${pad(h)}:${pad(m)}:${pad(sec)},${pad(ms, 3)}`;
}

// sentences: [{text, start, duration}]；返回 SRT 文本。
export function toSrt(sentences) {
  return (sentences || [])
    .filter((s) => s && String(s.text || '').trim())
    .map((s, i) => {
      const start = Number(s.start) || 0;
      const end = start + (Number(s.duration) || 0);
      return `${i + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${String(s.text).trim()}\n`;
    })
    .join('\n');
}

// 纯文本版（无时间戳）：适合 importText 的普通课程导入。
export function toPlainText(sentences) {
  return (sentences || [])
    .filter((s) => s && String(s.text || '').trim())
    .map((s) => String(s.text).trim())
    .join('\n');
}
