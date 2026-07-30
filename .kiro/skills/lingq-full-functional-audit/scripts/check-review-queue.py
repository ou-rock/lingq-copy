import argparse
import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')
    parser = argparse.ArgumentParser()
    parser.add_argument(
        '--languages',
        default='japanese,cantonese,german,italian,korean',
        help='comma separated target languages to probe'
    )
    args = parser.parse_args()

    js = f"""
    (async function() {{
      try {{
        var languages = {args.languages!r}.split(',').map(function(s) {{ return s.trim(); }}).filter(Boolean);
        var rows = [];
        var totalDue = 0;
        var totalReviewable = 0;

        for (var i = 0; i < languages.length; i++) {{
          var lang = languages[i];
          var row = {{ language: lang, dueCount: null, cardCount: null, reviewableWords: null }};

          var countRes = await fetch('/api/review/' + lang + '/count');
          if (countRes.ok) {{
            var countBody = await countRes.json();
            row.dueCount = countBody.count;
          }}

          var cardsRes = await fetch('/api/review/' + lang);
          if (cardsRes.ok) {{
            var cards = await cardsRes.json();
            row.cardCount = Array.isArray(cards) ? cards.length : null;
          }}

          // Words at level 2-3 are the population that SHOULD be scheduled for review.
          var vocabRes = await fetch('/api/vocabulary/' + lang + '?perPage=1000');
          if (vocabRes.ok) {{
            var vocab = await vocabRes.json();
            var words = (vocab && vocab.words) || [];
            row.reviewableWords = words.filter(function(w) {{
              return w.level === 2 || w.level === 3;
            }}).length;
          }}

          if (row.dueCount) {{ totalDue += row.dueCount; }}
          if (row.reviewableWords) {{ totalReviewable += row.reviewableWords; }}
          rows.push(row);
        }}

        // The tell: a healthy install has scheduled records for its level 2-3 words.
        // Reviewable words present but zero due cards everywhere means nothing was
        // ever scheduled, and the empty-queue UI is indistinguishable from "all done".
        var starved = totalReviewable > 0 && totalDue === 0;

        return JSON.stringify({{
          perLanguage: rows,
          totalReviewableWords: totalReviewable,
          totalDueCards: totalDue,
          verdict: starved
            ? 'FAIL: level 2-3 words exist but no language has a single due card, review scheduling never runs'
            : (totalReviewable === 0
                ? 'INCONCLUSIVE: no level 2-3 words exist yet, promote a word to level 2 and re-run'
                : 'PASS: due cards are being scheduled')
        }});
      }} catch (e) {{
        return JSON.stringify({{ error: true, message: e.message }});
      }}
    }})()
    """
    print(js)


if __name__ == '__main__':
    main()
