import argparse
import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')
    parser = argparse.ArgumentParser()
    parser.add_argument('language', help='target language whose stats are cross-checked')
    args = parser.parse_args()

    js = f"""
    (async function() {{
      try {{
        var lang = {args.language!r};

        var statsRes = await fetch('/api/stats/' + lang);
        if (!statsRes.ok) {{
          return JSON.stringify({{ error: true, message: 'GET /api/stats failed with ' + statsRes.status }});
        }}
        var stats = await statsRes.json();

        var vocabRes = await fetch('/api/vocabulary/' + lang + '?perPage=1000');
        var counted = null;
        if (vocabRes.ok) {{
          var vocab = await vocabRes.json();
          var words = (vocab && vocab.words) || [];
          counted = {{
            level1: words.filter(function(w) {{ return w.level === 1; }}).length,
            level2: words.filter(function(w) {{ return w.level === 2; }}).length,
            level3: words.filter(function(w) {{ return w.level === 3; }}).length,
            level4: words.filter(function(w) {{ return w.level === 4; }}).length
          }};
        }}

        // An unsupported language yields an all-zero distribution that is
        // trivially self-consistent, so verify the language is really in use.
        var lessonsRes = await fetch('/api/lessons');
        if (lessonsRes.ok) {{
          var lessons = await lessonsRes.json();
          var known = Array.from(new Set((lessons || []).map(function(l) {{ return l.language; }})));
          if (known.length > 0 && known.indexOf(lang) === -1) {{
            return JSON.stringify({{
              error: true,
              message: 'no lessons exist for language "' + lang + '", available: ' + known.join(', ')
            }});
          }}
        }}

        var dist = stats.distribution || {{}};
        var sumOfLevels = (dist.level1 || 0) + (dist.level2 || 0) + (dist.level3 || 0) + (dist.level4 || 0);

        // The distribution must add up to its own total, and the headline
        // "known words" figure must agree with the level 4 bucket.
        var totalConsistent = dist.total === undefined || dist.total === sumOfLevels;
        var knownConsistent = stats.knownWordsCount === undefined || stats.knownWordsCount === (dist.level4 || 0);

        // What the stats page actually paints. Only read it when the stats page
        // is the one on screen, otherwise reader chrome leaks in as false data.
        var onStatsPage = location.pathname.indexOf('/stats') === 0;
        var renderedNumbers = onStatsPage
          ? Array.from(document.querySelectorAll('div, span'))
              .map(function(el) {{ return el.innerText; }})
              .filter(function(t) {{ return t && /已掌握词汇|课程数/.test(t) && t.length < 40; }})
              .slice(0, 8)
          : null;

        var problems = [];
        if (!totalConsistent) {{ problems.push('distribution.total does not equal the sum of its levels'); }}
        if (!knownConsistent) {{ problems.push('knownWordsCount does not equal distribution.level4'); }}

        return JSON.stringify({{
          language: lang,
          knownWordsCount: stats.knownWordsCount,
          distribution: dist,
          sumOfLevels: sumOfLevels,
          countedFromVocabulary: counted,
          readFromStatsPage: onStatsPage,
          renderedSnippets: renderedNumbers,
          problems: problems,
          verdict: problems.length > 0
            ? 'FAIL: ' + problems.join('; ')
            : 'PASS: statistics are internally consistent'
        }});
      }} catch (e) {{
        return JSON.stringify({{ error: true, message: e.message }});
      }}
    }})()
    """
    print(js)


if __name__ == '__main__':
    main()
