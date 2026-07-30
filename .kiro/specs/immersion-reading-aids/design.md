# Design Document: Immersion Reading Aids

## Overview

本设计为沉浸阅读模式新增一组可切换的阅读辅助系统。后端通过 `reading-aid-service` 根据用户词汇等级和启用的辅助类型，为每个 token 计算渲染元数据；前端通过 `ReadingAidPanel` 提供开关控制面板，并在 `ArticleArea` 的 zen 模式中叠加辅助视觉效果。

核心设计原则：
- **纯函数计算层**：辅助元数据的计算是无副作用的纯函数，方便测试和缓存
- **组合渲染**：各辅助类型占据不同 CSS 层，互不冲突
- **语言感知**：根据课程语言动态展示可用辅助项
- **渐进隐藏**：依据 Aid_Visibility_Rule，已掌握的词不显示辅助信息

## Architecture

```mermaid
graph TD
    subgraph Frontend
        RP[ReaderPage] --> AA[ArticleArea - zen mode]
        RP --> RAP[ReadingAidPanel]
        RAP -->|toggle state| LS[LocalStorage]
        AA -->|renders| TR[TokenRenderer with aid overlays]
    end

    subgraph Backend
        API[GET /api/lessons/:id/reading-aids] --> RAS[ReadingAidService]
        RAS --> VS[VocabularyStore - word levels]
        RAS --> TK[Tokenizer data - reading, POS, baseForm]
        RAS --> ML[MorphemeLookup]
    end

    RP -->|fetch aids metadata| API
    RAP -->|enabled aids list| RP
```

**数据流**：
1. 用户进入 zen 模式 → `ReadingAidPanel` 从 localStorage 加载 toggle 状态
2. 前端发送 `GET /api/lessons/:id/reading-aids?aids=bionic,furigana,...`
3. 后端 `ReadingAidService` 查询 token 数据和用户词汇等级，为每个 token 计算辅助元数据
4. 前端 `TokenRenderer` 根据元数据叠加 CSS 样式和 ruby 注音

## Components and Interfaces

### Backend: ReadingAidService (`backend/src/services/reading-aid-service.ts`)

```typescript
/** 阅读辅助类型 */
export type ReadingAidType =
  | 'levelColor'      // 等级颜色高亮 (通用)
  | 'bionic'          // Bionic Reading 加粗 (german/italian)
  | 'morpheme'        // 词根词缀标注 (german/italian)
  | 'furigana'        // 振り仮名 (japanese)
  | 'posHighlight'    // 词性高亮 (japanese)
  | 'jyutping'        // 粤拼标注 (cantonese)
  | 'romanization';   // 罗马音标注 (korean)

/** 单个 token 的辅助渲染元数据 */
export interface ReadingAidMetadata {
  position: number;
  text: string;
  level: WordLevel;
  aids: Partial<Record<ReadingAidType, AidAnnotation>>;
}

/** 辅助注解值 (各类型不同) */
export type AidAnnotation =
  | LevelColorAnnotation
  | BionicAnnotation
  | MorphemeAnnotation
  | FuriganaAnnotation
  | PosAnnotation
  | JyutpingAnnotation
  | RomanizationAnnotation;

export interface LevelColorAnnotation {
  type: 'levelColor';
  color: string;       // hex color, e.g. '#6cb0ff'
}

export interface BionicAnnotation {
  type: 'bionic';
  boldCount: number;   // number of chars to bold (1-4)
}

export interface MorphemeAnnotation {
  type: 'morpheme';
  morphemes: string[]; // ordered array of morpheme substrings
  opacity: number;     // 1.0 | 0.5 based on level
}

export interface FuriganaAnnotation {
  type: 'furigana';
  reading: string;     // hiragana reading
  opacity: number;     // 1.0 | 0.5
}

export interface PosAnnotation {
  type: 'posHighlight';
  color: string | null; // underline color or null if POS not in mapping
}

export interface JyutpingAnnotation {
  type: 'jyutping';
  syllables: { text: string; tone: number; color: string }[];
  opacity: number;
}

export interface RomanizationAnnotation {
  type: 'romanization';
  text: string;        // romanized text
  opacity: number;
}
```

**核心纯函数：**

```typescript
/** 获取指定语言可用的辅助类型列表 */
export function getAidsForLanguage(language: TargetLanguage): {
  universal: ReadingAidType[];
  languageSpecific: ReadingAidType[];
};

/** 计算辅助注解的可见性 (opacity) */
export function getAidOpacity(level: WordLevel): number;
// L1/L2 → 1.0, L3 → 0.5, L4 → 0

/** 等级颜色映射 */
export function getLevelColor(level: WordLevel): string;

/** 计算 Bionic 加粗字符数 */
export function computeBionicSplit(tokenText: string): number;
// ceil(len * 0.4), clamp [1, 4], 0 for punctuation-only

/** 计算 POS 颜色映射 */
export function getPosColor(partOfSpeech: string | undefined): string | null;

/** 判断 token 是否包含汉字 */
export function hasKanji(text: string): boolean;

/** 解析粤拼音节及声调 */
export function parseJyutpingSyllables(jyutping: string): { text: string; tone: number; color: string }[];

/** 获取声调颜色 */
export function getToneColor(tone: number): string;

/** 为一组 token 计算完整辅助元数据 */
export function computeReadingAids(
  tokens: Token[],
  wordLevels: Map<string, WordLevel>,
  enabledAids: ReadingAidType[],
  language: TargetLanguage,
  morphemeLookup?: Map<string, string[]>
): ReadingAidMetadata[];
```

### Backend: API Route (`backend/src/routes/reading-aids.ts`)

```typescript
/**
 * GET /api/lessons/:id/reading-aids
 * Query params:
 *   aids - comma-separated list of ReadingAidType values
 * Response: ReadingAidMetadata[]
 */
router.get('/lessons/:id/reading-aids', (req, res) => { ... });
```

### Frontend: ReadingAidPanel (`frontend/src/components/Reader/ReadingAidPanel.tsx`)

```typescript
interface ReadingAidPanelProps {
  language: string;
  enabledAids: Set<ReadingAidType>;
  onToggleAid: (aid: ReadingAidType, enabled: boolean) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}
```

功能：
- 两个分组（通用 / 语言专属），每组最多 5 个开关
- 全部关闭时自动折叠为图标按钮
- 状态持久化到 localStorage key: `reading-aids-${language}`

### Frontend: Toggle State Persistence

```typescript
const STORAGE_KEY_PREFIX = 'reading-aids-';

/** 保存 toggle 状态到 localStorage */
export function saveToggleStates(language: string, aids: Record<ReadingAidType, boolean>): void;

/** 从 localStorage 加载 toggle 状态，失败时返回全部启用的默认值 */
export function loadToggleStates(language: string, availableAids: ReadingAidType[]): Record<ReadingAidType, boolean>;
```

### Frontend: Token Rendering with Aid Overlays

在 `ArticleArea` 的 zen 模式中，token 渲染逻辑增强为：

```typescript
function renderTokenWithAids(token: TokenData, aidMeta: ReadingAidMetadata): JSX.Element {
  // 根据 aidMeta.aids 中的各类型注解，叠加渲染：
  // 1. Ruby annotation (furigana / jyutping / romanization) — 上方或下方
  // 2. Background color (levelColor)
  // 3. Font-weight split (bionic)
  // 4. Border separators (morpheme)
  // 5. Border-bottom underline (posHighlight)
}
```

### Frontend: API Client Extension

```typescript
export interface ReadingAidMetadata {
  position: number;
  text: string;
  level: number;
  aids: Record<string, any>;
}

export function getReadingAids(
  lessonId: string,
  aids: string[]
): Promise<ReadingAidMetadata[]> {
  const aidsParam = aids.join(',');
  return request<ReadingAidMetadata[]>(`/lessons/${lessonId}/reading-aids?aids=${aidsParam}`);
}
```

## Data Models

### Aid Availability Mapping

| Language   | Universal Aids | Language-Specific Aids         |
|-----------|---------------|-------------------------------|
| cantonese | levelColor    | jyutping                      |
| japanese  | levelColor    | furigana, posHighlight        |
| german    | levelColor    | bionic, morpheme              |
| italian   | levelColor    | bionic, morpheme              |
| korean    | levelColor    | romanization                  |

### Level Color Mapping

| WordLevel | Color     | Hex       |
|-----------|-----------|-----------|
| 1 (new)   | Blue      | #6cb0ff   |
| 2 (learning) | Yellow | #ffe100  |
| 3 (near mastery) | Green | #c6ffc0 |
| 4 (known) | Transparent | transparent |

### Aid Visibility Rule

| WordLevel | Annotation Opacity | Bionic Applies | POS Applies |
|-----------|--------------------|----------------|-------------|
| 1         | 1.0                | Yes            | Yes         |
| 2         | 1.0                | Yes            | Yes         |
| 3         | 0.5                | No             | Yes         |
| 4         | 0                  | No             | Yes         |

注：POS_Highlight 不受 visibility rule 限制，所有等级均显示（帮助学习语法模式）。

### POS Color Mapping (Japanese)

| Part of Speech | Color | CSS Value |
|---------------|-------|-----------|
| 名詞 (noun)   | Blue  | #1976d2   |
| 動詞 (verb)   | Red   | #d32f2f   |
| 形容詞 (adj)  | Green | #388e3c   |
| 助詞 (particle)| Gray | #757575   |
| Other         | None  | null      |

### Jyutping Tone Color Mapping

| Tone | Color  | Hex     |
|------|--------|---------|
| 1    | Red    | #d32f2f |
| 2    | Orange | #f57c00 |
| 3    | Blue   | #1976d2 |
| 4    | Green  | #388e3c |
| 5    | Purple | #7b1fa2 |
| 6    | Gray   | #757575 |

### LocalStorage Schema

Key: `reading-aids-${language}` (e.g., `reading-aids-japanese`)

Value (JSON):
```json
{
  "levelColor": true,
  "furigana": true,
  "posHighlight": false
}
```

### Morpheme Lookup

后端维护一个简单的 `Map<string, string[]>` 形式的词根词缀分解表，用于德语和意大利语。初始版本使用基于 baseForm 的静态查找表，后续可扩展为动态分析。

```typescript
// 示例
morphemeLookup.get('unglaublich') // → ['un', 'glaub', 'lich']
morphemeLookup.get('impossibile') // → ['im', 'possibil', 'e']
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Aid availability per language

*For any* valid TargetLanguage, `getAidsForLanguage(language)` SHALL return a result where: (a) `universal` always contains `'levelColor'`, (b) `languageSpecific` contains only aids designated for that language (furigana/posHighlight for japanese, bionic/morpheme for german/italian, jyutping for cantonese, romanization for korean), (c) total aids count (universal + languageSpecific) is ≤ 5 per section, and (d) at most one ruby-type aid (furigana, jyutping, or romanization) appears in the result.

**Validates: Requirements 1.2, 1.7, 4.4, 5.5, 6.7, 7.5, 8.6, 9.6, 11.2**

### Property 2: Toggle state persistence round-trip

*For any* valid TargetLanguage and any record of aid-type-to-boolean mappings, saving the toggle states via `saveToggleStates(language, states)` and then loading them via `loadToggleStates(language, availableAids)` SHALL return a record equal to the originally saved states (for the aids that are in `availableAids`).

**Validates: Requirements 1.3, 1.4, 7.7**

### Property 3: Level-to-color mapping

*For any* WordLevel value (1, 2, 3, or 4), `getLevelColor(level)` SHALL return the hex color specified in the Level Color Mapping table: 1→'#6cb0ff', 2→'#ffe100', 3→'#c6ffc0', 4→'transparent'.

**Validates: Requirements 2.1, 2.4, 2.5**

### Property 4: Aid visibility rule

*For any* WordLevel, `getAidOpacity(level)` SHALL return 1.0 for Level 1 or 2, 0.5 for Level 3, and 0 for Level 4. This rule applies uniformly to all annotation-type aids (furigana, jyutping, romanization, morpheme, bionic) across all languages.

**Validates: Requirements 3.1, 3.2, 3.3, 3.5, 4.2, 5.2, 6.4, 8.3, 9.3**

### Property 5: Bionic split computation

*For any* non-empty string that is not composed solely of punctuation or whitespace, `computeBionicSplit(text)` SHALL return `Math.min(4, Math.max(1, Math.ceil(text.length * 0.4)))`. For strings that are entirely punctuation or whitespace, it SHALL return 0.

**Validates: Requirements 4.1**

### Property 6: Morpheme separator count

*For any* token with an associated morpheme array of length N (where N ≥ 2), the rendered output SHALL contain exactly N-1 separator positions. For tokens with no morpheme data or a single morpheme, the output SHALL contain 0 separators.

**Validates: Requirements 5.1, 5.4**

### Property 7: Annotation computation for tokens with readings

*For any* token in a lesson: (a) if language is japanese AND `hasKanji(token.text)` is true AND `token.reading` is non-null/non-empty, then `computeReadingAids` SHALL include a furigana annotation with that reading; (b) if language is japanese AND `hasKanji(token.text)` is false, no furigana annotation SHALL be included; (c) if language is cantonese AND `token.reading` is non-null, a jyutping annotation SHALL be included; (d) if language is korean AND `token.reading` is non-null, a romanization annotation SHALL be included.

**Validates: Requirements 6.1, 6.3, 6.5, 8.1, 8.5, 9.1, 9.5**

### Property 8: POS color mapping

*For any* partOfSpeech string, `getPosColor(pos)` SHALL return: '#1976d2' for '名詞', '#d32f2f' for '動詞', '#388e3c' for '形容詞', '#757575' for '助詞', and null for any other value including undefined/empty.

**Validates: Requirements 7.1, 7.2, 7.4**

### Property 9: Jyutping syllable parsing and tone coloring

*For any* valid Jyutping romanization string containing one or more syllables (each ending in a tone number 1-6), `parseJyutpingSyllables(jyutping)` SHALL return an array where each element has the correct syllable text and a color matching the tone color mapping (t1=red, t2=orange, t3=blue, t4=green, t5=purple, t6=gray).

**Validates: Requirements 8.2, 8.7**

### Property 10: Engine response structure invariant

*For any* array of tokens (length N) and any set of enabled aids, `computeReadingAids(tokens, levels, aids, language)` SHALL return an array of exactly N `ReadingAidMetadata` objects, each having a `position` matching the corresponding token's position, a `text` matching the token's text, and a valid `level` (1-4).

**Validates: Requirements 10.1, 10.7**

### Property 11: JSON serialization round-trip

*For any* valid `ReadingAidMetadata[]` array, `JSON.parse(JSON.stringify(data))` SHALL produce a value that deep-equals the original array.

**Validates: Requirements 10.8**

### Property 12: Aid CSS layer non-conflict

*For any* combination of simultaneously enabled reading aids applied to a single token, the CSS properties modified by each aid SHALL be disjoint: ruby annotations use `ruby/rt` elements (above/below line), levelColor uses `background-color`, bionic uses `font-weight`, morpheme uses `border-left`/`border-right`, posHighlight uses `border-bottom`. No two active aids SHALL modify the same CSS property.

**Validates: Requirements 11.1, 11.3**

## Error Handling

| Scenario | Handling |
|----------|----------|
| localStorage unavailable/corrupted | Default all toggles to enabled (on); log warning to console |
| Unknown aid type in API request | Silently ignore; process remaining valid aids |
| Lesson not found (invalid lessonId) | Return 404 with `{ error: '课程未找到' }` |
| Token has no WordLevel entry | Treat as Level 1 (new word) |
| Token.reading is null/empty | Skip annotation for that token; no placeholder space |
| Morpheme data unavailable | Render token without separators |
| Empty aids array in request | Return metadata with position/text/level only, no `aids` entries |
| POS undefined/unrecognized | No underline applied |

## Testing Strategy

### Property-Based Testing

使用 **fast-check** 作为 property-based testing 库（已适配 vitest）。

每个 property test 运行最少 **100 次迭代**。

每个 test 标注格式：`Feature: immersion-reading-aids, Property {N}: {property_text}`

测试文件：`backend/src/services/reading-aid-service.test.ts`

**Property tests 覆盖**：
- Property 1-12（所有纯函数的正确性验证）

### Unit Tests (Example-Based)

- `ReadingAidPanel` 首次渲染时默认全部启用
- localStorage 损坏时的 fallback 行为
- POS_Highlight 默认关闭（日语首次使用）
- 全部 toggle 关闭时面板折叠
- API 404 响应（lessonId 不存在）
- 空 aids 数组返回精简结构

### Integration Tests

- 完整 API 请求：2000 token 课程响应时间 < 500ms
- 前端 toggle → API 请求 → 渲染完整流程
- Level 变更后 200ms 内辅助信息更新

### Test Configuration

```typescript
// vitest.config.ts 中无需额外配置
// fast-check 在 test 文件中直接使用：
import fc from 'fast-check';
import { describe, it, expect } from 'vitest';

describe('ReadingAidService Properties', () => {
  it('Property 1: Aid availability per language', () => {
    // Feature: immersion-reading-aids, Property 1: Aid availability per language
    fc.assert(fc.property(
      fc.constantFrom('cantonese', 'japanese', 'german', 'italian', 'korean'),
      (language) => { /* ... */ }
    ), { numRuns: 100 });
  });
});
```
