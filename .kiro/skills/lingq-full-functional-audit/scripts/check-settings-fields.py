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

        for (var i = 0; i < languages.length; i++) {{
          var lang = languages[i];
          var res = await fetch('/api/settings/immersion/' + lang);
          if (!res.ok) {{
            rows.push({{ language: lang, error: 'HTTP ' + res.status }});
            continue;
          }}
          var body = await res.json();

          // Count level 3+ words independently, so we know the true threshold progress
          // regardless of which field name the backend chose to expose it under.
          var vocabRes = await fetch('/api/vocabulary/' + lang + '?perPage=1000');
          var actualLevel3Plus = null;
          if (vocabRes.ok) {{
            var vocab = await vocabRes.json();
            var words = (vocab && vocab.words) || [];
            actualLevel3Plus = words.filter(function(w) {{ return w.level >= 3; }}).length;
          }}

          rows.push({{
            language: lang,
            responseKeys: Object.keys(body),
            enabled: body.enabled,
            threshold: body.threshold,
            countUnderBackendKey: body.currentCount !== undefined ? body.currentCount : null,
            countUnderLegacyKey: body.currentLevel3PlusCount !== undefined ? body.currentLevel3PlusCount : null,
            actualLevel3PlusWords: actualLevel3Plus
          }});
        }}

        // The count must reach the page under some key. Judging by key name alone
        // would go stale whenever either side renames its field, so compare what
        // the settings page actually shows against the independently counted total.
        var exposedCount = rows.filter(function(r) {{
          return !r.error && r.countUnderBackendKey === null && r.countUnderLegacyKey === null;
        }});

        // What the settings page actually shows on screen, when it is open.
        var onSettingsPage = location.pathname.indexOf('/settings') === 0;
        var renderedThresholds = Array.from(document.querySelectorAll('span'))
          .map(function(s) {{
            var m = s.innerText.match(/Level 3\\+\\s*词汇:\\s*(\\d+)\\s*\\/\\s*(\\d+)/);
            return m ? {{ shown: Number(m[1]), threshold: Number(m[2]) }} : null;
          }})
          .filter(function(v) {{ return v !== null; }});

        // The decisive check: every non-zero real count must appear somewhere on
        // the page. A count stuck at 0 while words exist is the actual defect.
        var trueCounts = rows
          .filter(function(r) {{ return !r.error && r.actualLevel3PlusWords > 0; }})
          .map(function(r) {{ return r.actualLevel3PlusWords; }});
        var shownValues = renderedThresholds.map(function(r) {{ return r.shown; }});
        var missingFromPage = trueCounts.filter(function(n) {{
          return shownValues.indexOf(n) === -1;
        }});

        var problems = [];
        if (exposedCount.length > 0) {{
          problems.push('the level 3+ count is absent from the settings response entirely');
        }}
        if (onSettingsPage && trueCounts.length > 0 && renderedThresholds.length === 0) {{
          problems.push('the settings page rendered no threshold progress at all');
        }}
        if (onSettingsPage && missingFromPage.length > 0) {{
          problems.push('these real level 3+ counts never reach the page: ' + missingFromPage.join(', '));
        }}

        return JSON.stringify({{
          perLanguage: rows,
          readFromSettingsPage: onSettingsPage,
          renderedOnPage: renderedThresholds,
          problems: problems,
          verdict: problems.length > 0
            ? 'FAIL: ' + problems.join('; ')
            : (onSettingsPage
                ? 'PASS: the real level 3+ count reaches the settings page'
                : 'PASS: the count is present in the response; run on /settings to also verify rendering')
        }});
      }} catch (e) {{
        return JSON.stringify({{ error: true, message: e.message }});
      }}
    }})()
    """
    print(js)


if __name__ == '__main__':
    main()
