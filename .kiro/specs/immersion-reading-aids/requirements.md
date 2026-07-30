# Requirements Document

## Introduction

本功能为沉浸阅读模式增加一组可切换的阅读辅助（Reading Aids），根据用户词汇学习进度（Level 1-4）智能展示视觉辅助信息。辅助信息包括等级色彩高亮、注音标注、Bionic Reading 风格加粗、词根词缀标注及词组标记等。五种目标语言（粤语、日语、德语、意大利语、韩语）共享通用辅助功能，同时各语言拥有特有辅助项。目标是在沉浸式阅读环境中提升阅读效率和理解程度，同时保持沉浸模式「仅用目标语释义」的核心原则不受影响。

## Glossary

- **Reading_Aid_Panel**: 阅读辅助控制面板，位于沉浸模式界面中，用于切换各辅助功能的开关
- **Reading_Aid_Engine**: 后端服务模块，负责根据用户词汇状态计算并返回各 token 的辅助渲染信息
- **Level_Color_Highlight**: 根据词汇学习等级（Level 1-4）为 token 添加对应颜色背景的通用辅助功能
- **Bionic_Marker**: 针对拉丁文字语言（德语/意大利语）的辅助功能，将单词前 N 个字母加粗以创建视觉锚点
- **Furigana_Annotator**: 针对日语的辅助功能，在汉字上方标注振り仮名读音
- **Jyutping_Annotator**: 针对粤语的辅助功能，在字符上方标注粤拼及声调
- **Romanization_Annotator**: 针对韩语的辅助功能，在韩文下方标注罗马音
- **Morpheme_Marker**: 针对拉丁文字语言的辅助功能，标注词根与词缀边界
- **POS_Highlight**: 针对日语的辅助功能，根据词性（名词、动词、形容词等）对 token 添加不同颜色标识
- **Token**: 分词后的最小文本单元
- **WordLevel**: 词汇学习等级，1=新词、2=学习中、3=接近掌握、4=已掌握
- **Immersion_Mode**: 沉浸模式，所有释义仅用目标语及 Level 3+ 已知词汇定义生词
- **Aid_Visibility_Rule**: 辅助信息可见性规则，决定哪些 level 的词展示辅助信息

## Requirements

### Requirement 1: 阅读辅助控制面板

**User Story:** As a language learner, I want a panel to toggle reading aids on/off in immersion mode, so that I can customize my reading experience based on my current needs.

#### Acceptance Criteria

1. WHEN the user enters Immersion_Mode, THE Reading_Aid_Panel SHALL render as a collapsible toolbar positioned within the Reader's zen view area, initially in expanded state
2. THE Reading_Aid_Panel SHALL display toggle switches for the following reading aids: "通用辅助" (universal) section containing "颜色高亮" (color highlighting); "语言专属辅助" (language-specific) section containing aids determined by the current lesson's Target_Language
3. WHEN the user toggles a reading aid switch, THE Reading_Aid_Panel SHALL persist the toggle state to local storage keyed by Target_Language within 1 second of the toggle action
4. WHEN the user re-enters Immersion_Mode for the same Target_Language, THE Reading_Aid_Panel SHALL restore previously saved toggle states from local storage
5. IF local storage is unavailable or the stored toggle data is corrupted (unparseable), THEN THE Reading_Aid_Panel SHALL default all toggles to the enabled (on) state and display the panel without error
6. WHEN no prior toggle state exists for the current Target_Language (first use), THE Reading_Aid_Panel SHALL default all toggles to the enabled (on) state
7. THE Reading_Aid_Panel SHALL group toggles into two labeled sections: "通用辅助" (universal aids available for all languages) and "语言专属辅助" (aids specific to the current Target_Language), each section displaying a maximum of 5 toggle switches
8. WHEN all reading aid toggles are set to disabled, THE Reading_Aid_Panel SHALL collapse to a single icon button; WHEN the user clicks the icon button, THE Reading_Aid_Panel SHALL expand to show all toggle switches

### Requirement 2: 等级颜色高亮（通用）

**User Story:** As a language learner, I want words color-highlighted by their learning level in immersion mode, so that I can quickly identify which words I still need to learn.

#### Acceptance Criteria

1. WHILE Level_Color_Highlight is enabled, THE Article_Area SHALL apply background colors to each token based on its Word_Status: Level 1 = blue (#6cb0ff), Level 2 = yellow (#ffe100), Level 3 = green (#c6ffc0), Level 4 = transparent (no visible background)
2. WHILE Level_Color_Highlight is disabled, THE Article_Area SHALL render all tokens with transparent background regardless of their Word_Status
3. WHEN a Word's Word_Status changes while Level_Color_Highlight is enabled, THE Article_Area SHALL update that token's background color to the corresponding level color within 500 milliseconds without requiring a page refresh
4. THE Level_Color_Highlight SHALL apply the same color mapping identically across all five supported Target_Languages (cantonese, japanese, german, italian, korean)
5. IF a token has no Word_Status assigned (not yet present in the vocabulary database), THEN THE Article_Area SHALL render that token with the Level 1 (blue, #6cb0ff) background color

### Requirement 3: 辅助信息可见性规则

**User Story:** As a language learner, I want reading aids to appear only on words I am still learning, so that known words do not clutter my reading view.

#### Acceptance Criteria

1. THE Aid_Visibility_Rule SHALL determine that annotation-type aids (Furigana for Japanese, Jyutping for Cantonese, Romanization for Korean, Morpheme for German/Italian) display at full opacity only for tokens at Level 1 or Level 2
2. THE Aid_Visibility_Rule SHALL determine that Level 3 tokens display annotation aids at 50% opacity
3. THE Aid_Visibility_Rule SHALL determine that Level 4 tokens never display annotation-type aids
4. WHEN the user changes a word's level (upgrade or downgrade) during the reading session, THE Reading_Aid_Engine SHALL update the visibility of that word's aids within 200ms to reflect the new level's visibility rule
5. THE Aid_Visibility_Rule SHALL apply the same opacity and display rules to all annotation-type aids regardless of Target_Language
6. WHEN a new Lesson is opened in the Reader, THE Reading_Aid_Engine SHALL render annotation aids for all tokens according to each token's current Word_Status level without requiring user action

### Requirement 4: Bionic Reading 风格加粗（德语/意大利语）

**User Story:** As a German or Italian learner, I want the first few letters of unfamiliar words bolded in Bionic Reading style, so that my eyes can track text faster while my brain fills in the rest.

#### Acceptance Criteria

1. WHILE Bionic_Marker is enabled AND the lesson language is german or italian, THE Bionic_Marker SHALL bold the first N characters of each token where N = ceil(token.length * 0.4) with a minimum of 1 and maximum of 4; tokens that consist solely of punctuation or whitespace SHALL not receive bold styling
2. THE Bionic_Marker SHALL apply bold styling only to tokens at Level 1 or Level 2 per the Aid_Visibility_Rule; Level 3 and Level 4 tokens SHALL render entirely at font-weight 400
3. THE Bionic_Marker SHALL render the bold portion using font-weight 700 and the remaining portion using font-weight 400
4. WHEN the lesson language is not german or italian, THE Reading_Aid_Panel SHALL hide the Bionic_Marker toggle
5. WHILE both Bionic_Marker and Level_Color_Highlight are enabled, THE Bionic_Marker SHALL apply font-weight styling independently of the background-color applied by Level_Color_Highlight, such that the token displays both the level-appropriate background color and the bionic bold on its first N characters simultaneously
6. WHEN the user upgrades a token's Word_Status from Level 2 to Level 3 during a reading session, THE Bionic_Marker SHALL remove bold styling from that token within 200ms

### Requirement 5: 词根词缀标注（德语/意大利语）

**User Story:** As a German or Italian learner, I want to see morpheme boundaries (root and affix) marked on unfamiliar words, so that I can understand word composition and build vocabulary more efficiently.

#### Acceptance Criteria

1. WHILE Morpheme_Marker is enabled AND the lesson language is german or italian, THE Morpheme_Marker SHALL display visual separators between identified morpheme boundaries, rendered as vertical lines of 1px width and 80% of the token's line-height
2. THE Morpheme_Marker SHALL apply only to tokens at Level 1 or Level 2 per the Aid_Visibility_Rule; Level 3 tokens SHALL display morpheme separators at 50% opacity per the Aid_Visibility_Rule
3. THE Morpheme_Marker SHALL use morpheme data provided by the tokenizer's baseForm and a morpheme segmentation lookup that returns an ordered array of morpheme substrings for each token
4. IF morpheme data is unavailable for a token OR the token contains only a single morpheme, THEN THE Morpheme_Marker SHALL render the token without morpheme separators
5. WHEN the lesson language is not german or italian, THE Reading_Aid_Panel SHALL hide the Morpheme_Marker toggle
6. WHEN Bionic_Marker and Morpheme_Marker are both enabled for the same token, THE Morpheme_Marker SHALL position separators at morpheme boundaries independently of the bionic bold split point, without overlapping the bold boundary visually

### Requirement 6: 振り仮名注音（日语）

**User Story:** As a Japanese learner, I want furigana readings displayed above kanji I am still learning, so that I can read fluently without stopping to look up pronunciations.

#### Acceptance Criteria

1. WHILE Furigana_Annotator is enabled AND the lesson language is japanese, THE Furigana_Annotator SHALL render ruby annotations with the full hiragana reading (from Token.reading) above each token containing one or more kanji characters, including mixed kanji-hiragana tokens such as "食べる"
2. THE Furigana_Annotator SHALL use the reading data from the Token.reading field produced by the MeCab tokenizer
3. IF Token.reading is null or empty for a token containing kanji, THEN THE Furigana_Annotator SHALL render the token without ruby annotation
4. THE Furigana_Annotator SHALL apply only to tokens at Level 1 or Level 2 per the Aid_Visibility_Rule, with Level 3 tokens rendered at 50% opacity
5. IF a token contains no kanji characters (Unicode range U+4E00–U+9FFF and U+3400–U+4DBF), THEN THE Furigana_Annotator SHALL not render any ruby annotation for that token
6. THE Furigana_Annotator SHALL use HTML ruby/rt elements for semantic correctness and accessibility, with the rt element font size set to 50% of the parent token font size
7. WHEN the lesson language is not japanese, THE Reading_Aid_Panel SHALL hide the Furigana_Annotator toggle

### Requirement 7: 词性高亮（日语）

**User Story:** As a Japanese learner, I want words color-coded by part of speech, so that I can quickly identify grammatical patterns while reading.

#### Acceptance Criteria

1. WHILE POS_Highlight is enabled AND the lesson language is japanese, THE POS_Highlight SHALL apply a colored underline (2px solid bottom border) to each token based on its partOfSpeech value, displayed simultaneously with the existing word-level background color without overriding it
2. THE POS_Highlight SHALL use the following color mapping: 名詞(noun) = blue underline, 動詞(verb) = red underline, 形容詞(adjective) = green underline, 助詞(particle) = gray underline; tokens with any other partOfSpeech value SHALL receive no underline
3. THE POS_Highlight SHALL apply to tokens at all levels (Level 1-4) when enabled, since grammatical pattern recognition benefits learners regardless of vocabulary familiarity
4. IF Token.partOfSpeech is undefined or empty, THEN THE POS_Highlight SHALL not apply any underline to that token
5. WHEN the lesson language is not japanese, THE Reading_Aid_Panel SHALL hide the POS_Highlight toggle and not apply any POS underlines
6. WHEN the user opens a japanese lesson for the first time and has not previously changed the POS_Highlight setting, THE POS_Highlight SHALL default to disabled (off)
7. WHEN the user toggles POS_Highlight on or off, THE System SHALL persist this setting per Target_Language so that it remains in effect across sessions until the user changes it again

### Requirement 8: 粤拼标注与声调高亮（粤语）

**User Story:** As a Cantonese learner, I want Jyutping romanization with tone colors displayed above characters I am learning, so that I can internalize correct pronunciation while reading.

#### Acceptance Criteria

1. WHILE Jyutping_Annotator is enabled AND the lesson language is cantonese, THE Jyutping_Annotator SHALL render ruby annotations using HTML ruby/rt elements with Jyutping romanization above each token
2. THE Jyutping_Annotator SHALL color-code each syllable segment within the annotation text independently based on its tone number: tone 1 = red, tone 2 = orange, tone 3 = blue, tone 4 = green, tone 5 = purple, tone 6 = gray
3. THE Jyutping_Annotator SHALL apply only to tokens at Level 1 or Level 2 per the Aid_Visibility_Rule, with Level 3 tokens at 50% opacity, and Level 4 tokens SHALL receive no annotation
4. THE Jyutping_Annotator SHALL use the reading field from the Token data produced by the Jieba tokenizer with Jyutping lookup
5. IF Jyutping data is unavailable for a token, THEN THE Jyutping_Annotator SHALL render the token without annotation
6. WHEN the lesson language is not cantonese, THE Reading_Aid_Panel SHALL hide the Jyutping_Annotator toggle
7. WHEN a token contains multiple syllables, THE Jyutping_Annotator SHALL display the full Jyutping string (e.g., "nei5hou2") as a single ruby annotation above the token, with each syllable's text colored according to its respective tone number

### Requirement 9: 韩语罗马音标注（韩语）

**User Story:** As a Korean learner, I want romanization displayed below Hangul text I am still learning, so that I can verify pronunciation without interrupting my reading flow.

#### Acceptance Criteria

1. WHILE Romanization_Annotator is enabled AND the lesson language is korean, THE Romanization_Annotator SHALL render romanization text below each token using a font size equal to 70% of the token's font size
2. THE Romanization_Annotator SHALL use Revised Romanization of Korean standard for transliteration
3. THE Romanization_Annotator SHALL apply only to tokens at Level 1 or Level 2 per the Aid_Visibility_Rule, with Level 3 tokens at 50% opacity
4. THE Romanization_Annotator SHALL position the romanization directly beneath the corresponding token, horizontally centered relative to the token, with a vertical gap of 2px between the token baseline and the annotation top
5. IF the tokenizer does not provide a reading field for a token, THEN THE Reading_Aid_Engine SHALL compute romanization by decomposing Hangul syllable blocks (U+AC00–U+D7A3) into leading consonant + vowel + trailing consonant and mapping via standard Revised Romanization tables
6. IF a token contains no Hangul syllable blocks AND no reading field is available, THEN THE Romanization_Annotator SHALL render the token without annotation and SHALL NOT reserve vertical space for the missing annotation
7. WHEN the lesson language is not korean, THE Reading_Aid_Panel SHALL hide the Romanization_Annotator toggle

### Requirement 10: 阅读辅助引擎 API

**User Story:** As a frontend developer, I want a backend API that computes reading aid metadata for tokens, so that the UI can render aids without client-side language processing overhead.

#### Acceptance Criteria

1. WHEN the frontend sends a request containing a valid lessonId, language, and an array of enabled aid types, THE Reading_Aid_Engine SHALL return a JSON array of aid metadata objects, one per token in lesson order, where each object contains the token's position, text, WordLevel, and a map of aid-type to computed annotation value for each enabled aid type
2. THE Reading_Aid_Engine SHALL compute aid metadata by matching each token's text and language against the user's current WordLevel data, and applying the Aid_Visibility_Rule to determine which annotations to include per token
3. IF a token has no existing WordLevel entry in the vocabulary store, THEN THE Reading_Aid_Engine SHALL treat that token as Level 1 (new word) when computing aid annotations
4. THE Reading_Aid_Engine SHALL return the response within 500ms for lessons containing up to 2000 tokens
5. IF an unknown aid type is included in the enabled aid types array, THEN THE Reading_Aid_Engine SHALL ignore that aid type and process remaining valid types without returning an error
6. IF the provided lessonId does not correspond to an existing lesson, THEN THE Reading_Aid_Engine SHALL return an error response indicating the lesson was not found
7. IF the enabled aid types array is empty, THEN THE Reading_Aid_Engine SHALL return the token array with position, text, and WordLevel only, with no annotation data
8. THE Reading_Aid_Engine SHALL return aid metadata in a format that is serializable to JSON and parseable back to the original structure (round-trip property)

### Requirement 11: 辅助功能组合渲染

**User Story:** As a language learner, I want multiple reading aids to work together without visual conflicts, so that I get a coherent and readable enhanced text display.

#### Acceptance Criteria

1. WHEN multiple aids are enabled simultaneously, THE Reading_Aid_Engine SHALL compose aid renderings by applying each aid to a non-conflicting CSS layer in the following priority order: ruby annotations (positioned above the text line via `ruby` markup) > level highlight (token background-color) > bionic bold (font-weight on the first half of each token's characters) > morpheme separators (left/right border on token boundaries) > POS underline (text-decoration or border-bottom below the text line)
2. THE Reading_Aid_Engine SHALL render at most one ruby annotation type per token (Furigana, Jyutping, or Romanization), determined by the single Target_Language active in the current Lesson
3. WHEN Bionic_Marker and Morpheme_Marker are both enabled, THE Reading_Aid_Engine SHALL apply bionic bold (font-weight on the leading characters of each token) first, then render morpheme separators as visible borders at the first and last character positions of each tokenized Word unit, without altering the bolded characters
4. THE Reading_Aid_Engine SHALL maintain identical horizontal spacing between adjacent tokens (as defined by the base token margin in the design system) regardless of which combination of aids is enabled, ensuring that enabling or disabling any aid does not shift token positions horizontally
5. WHEN all aids are disabled, THE Reading_Aid_Engine SHALL render tokens in plain zen-mode style: no background-color highlighting, no ruby annotations, no border decorations, no text-decoration, and no font-weight modification beyond the base font-weight
6. WHEN a user toggles any reading aid on or off, THE Reading_Aid_Engine SHALL re-render affected tokens within 100ms without requiring a page refresh or scroll position reset
7. IF the combination of enabled aids causes a ruby annotation to be clipped by insufficient line-height, THEN THE Reading_Aid_Engine SHALL increase the line-height of the affected text block to fully display the ruby annotation without overlapping adjacent lines
