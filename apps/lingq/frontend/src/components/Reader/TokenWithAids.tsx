import React from 'react';

export interface AidMetadata {
  position: number;
  text: string;
  level: number;
  aids: Record<string, any>;
}

interface TokenWithAidsProps {
  text: string;
  aidMeta: AidMetadata | null;
  onClick?: () => void;
  selected?: boolean;
}

/** Tone color mapping for Jyutping (Cantonese) */
const TONE_COLORS: Record<number, string> = {
  1: '#d32f2f',
  2: '#f57c00',
  3: '#1976d2',
  4: '#388e3c',
  5: '#7b1fa2',
  6: '#757575',
};

/**
 * TokenWithAids renders a single token with all applicable reading aid overlays.
 * Aids are layered without conflict:
 * - Ruby annotations (above/below): furigana, jyutping, romanization
 * - Background color: levelColor
 * - Font-weight: bionic bold
 * - Border-right: morpheme separators
 * - Border-bottom: POS underline
 */
const TokenWithAids: React.FC<TokenWithAidsProps> = React.memo(function TokenWithAids({
  text,
  aidMeta,
  onClick,
  selected,
}) {
  // Always use the same base geometry, with or without aids, so enabling an aid
  // never shifts a token horizontally. A slim API response has no `aids` key.
  const aids: Record<string, any> = aidMeta?.aids ?? {};

  const hasFurigana = !!aids.furigana;
  const hasJyutping = !!aids.jyutping;
  const hasRomanization = !!aids.romanization;

  // Build base styles for the token wrapper
  // Line-height is deliberately NOT set here: it belongs to the containing text
  // block (see ArticleArea's zen content), because an inline element's own
  // line-height can't reliably reserve room for a ruby annotation above it.
  const wrapperStyle: React.CSSProperties = {
    ...baseTokenStyle,
    outline: selected ? '2px solid #333' : 'none',
    cursor: onClick ? 'pointer' : 'default',
  };

  // Level color background
  if (aids.levelColor) {
    wrapperStyle.backgroundColor = aids.levelColor.color;
  }

  // POS underline. `color` is null for parts of speech we don't colour, in which
  // case there's nothing to draw.
  if (aids.posHighlight?.color) {
    wrapperStyle.borderBottom = `2px solid ${aids.posHighlight.color}`;
  }

  /**
   * Styles for a <ruby> wrapper. Derived AFTER the decorations above so an
   * annotated token keeps its level colour and underline.
   *
   * `display` must NOT be forced here. Overriding it on a <ruby> element
   * collapses ruby layout: the <rt> stops floating above its base and becomes a
   * normal inline box, so it consumes horizontal space. That both widened the
   * level-colour background (it grew to include the reading) and pushed the
   * annotation out of alignment with the characters it annotates.
   */
  const rubyStyle: React.CSSProperties = { ...wrapperStyle };
  delete rubyStyle.display;

  // --- Ruby annotations (furigana / jyutping) ---
  if (hasFurigana) {
    const { reading, opacity } = aids.furigana;
    const innerContent = renderBionicAndMorpheme(text, aids);
    return (
      <ruby onClick={onClick} style={rubyStyle}>
        {innerContent}
        {/* ruby-align keeps a short reading centred over a longer base instead
            of stretching it across the full width. */}
        <rt style={{ fontSize: '50%', opacity, textAlign: 'center' }}>{reading}</rt>
      </ruby>
    );
  }

  if (hasJyutping) {
    const { syllables, opacity } = aids.jyutping;
    const innerContent = renderBionicAndMorpheme(text, aids);
    return (
      <ruby onClick={onClick} style={rubyStyle}>
        {innerContent}
        <rt style={{ fontSize: '50%', opacity, textAlign: 'center' }}>
          {syllables.map((syl: { text: string; tone: number; color: string }, i: number) => (
            <span key={i} style={{ color: syl.color || TONE_COLORS[syl.tone] || '#757575' }}>
              {syl.text}
            </span>
          ))}
        </rt>
      </ruby>
    );
  }

  // --- Romanization (below text) ---
  // Rendered as ruby with `ruby-position: under` rather than a flex column.
  // An inline-flex box takes its baseline from the flex line, which pushed the
  // token off the surrounding text's baseline and made lines look ragged.
  if (hasRomanization) {
    const { text: romanText, opacity } = aids.romanization;
    const innerContent = renderBionicAndMorpheme(text, aids);
    return (
      <ruby onClick={onClick} style={{ ...rubyStyle, rubyPosition: 'under' } as React.CSSProperties}>
        {innerContent}
        <rt style={{ fontSize: '70%', opacity, color: '#888', textAlign: 'center' }}>
          {romanText}
        </rt>
      </ruby>
    );
  }

  // --- No ruby annotation — render with bionic/morpheme/level/pos only ---
  const innerContent = renderBionicAndMorpheme(text, aids);
  return (
    <span onClick={onClick} style={wrapperStyle}>
      {innerContent}
    </span>
  );
});

/**
 * Renders inner token content with bionic bold and/or morpheme separators.
 * These are composable — bionic split applies across morpheme boundaries.
 */
function renderBionicAndMorpheme(
  text: string,
  aids: Record<string, any>
): React.ReactNode {
  const hasBionic = !!aids.bionic;
  const hasMorpheme = !!aids.morpheme;

  // Neither bionic nor morpheme — plain text
  if (!hasBionic && !hasMorpheme) {
    return text;
  }

  const boldCount = hasBionic ? aids.bionic.boldCount : 0;

  // Morpheme separators with bionic overlay.
  // The lookup may have matched on the token's base form, whose letters can differ
  // from the surface form. Only draw morpheme boundaries when the segments actually
  // reconstruct the displayed text, otherwise we'd silently rewrite the word.
  if (hasMorpheme) {
    const { morphemes, opacity } = aids.morpheme;
    const reconstructs =
      Array.isArray(morphemes) && morphemes.join('') === text;
    if (reconstructs && morphemes.length > 1) {
      let charIndex = 0;
      return morphemes.map((morpheme: string, mIdx: number) => {
        const isLast = mIdx === morphemes.length - 1;
        const morphemeChars: React.ReactNode[] = [];

        for (let c = 0; c < morpheme.length; c++) {
          const isBold = hasBionic && charIndex < boldCount;
          morphemeChars.push(
            <span
              key={`${mIdx}-${c}`}
              style={{ fontWeight: isBold ? 700 : 400 }}
            >
              {morpheme[c]}
            </span>
          );
          charIndex++;
        }

        const segmentStyle: React.CSSProperties = isLast
          ? {}
          : {
              borderRight: `1px solid rgba(255,100,100,${opacity != null ? opacity * 0.6 : 0.6})`,
              paddingRight: '1px',
              marginRight: '1px',
            };

        return (
          <span key={mIdx} style={segmentStyle}>
            {morphemeChars}
          </span>
        );
      });
    }
  }

  // Bionic only (no morphemes)
  if (hasBionic && boldCount > 0) {
    const boldPart = text.slice(0, boldCount);
    const normalPart = text.slice(boldCount);
    return (
      <>
        <span style={{ fontWeight: 700 }}>{boldPart}</span>
        <span style={{ fontWeight: 400 }}>{normalPart}</span>
      </>
    );
  }

  return text;
}

const baseTokenStyle: React.CSSProperties = {
  display: 'inline',
  // Vertical padding only. Horizontal padding on a ruby element pushes the
  // annotation off-centre relative to its base characters.
  padding: '2px 0',
  borderRadius: '3px',
  verticalAlign: 'baseline',
};

export default TokenWithAids;
