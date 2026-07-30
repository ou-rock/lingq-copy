import argparse
import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')
    parser = argparse.ArgumentParser()
    parser.add_argument('lesson_id', help='lesson id to compute reading aids for')
    parser.add_argument(
        '--aids',
        default='levelColor,furigana,posHighlight,jyutping,romanization,morpheme,bionic',
        help='comma separated reading aid types to request'
    )
    args = parser.parse_args()

    js = f"""
    (async function() {{
      try {{
        var lessonId = {args.lesson_id!r};
        var aids = {args.aids!r};

        var lessonRes = await fetch('/api/lessons/' + lessonId);
        if (!lessonRes.ok) {{
          return JSON.stringify({{ error: true, message: 'lesson ' + lessonId + ' not found (' + lessonRes.status + ')' }});
        }}
        var lesson = await lessonRes.json();

        var res = await fetch('/api/lessons/' + lessonId + '/reading-aids?aids=' + encodeURIComponent(aids));
        if (!res.ok) {{
          return JSON.stringify({{ error: true, message: 'reading-aids endpoint failed with ' + res.status }});
        }}
        var tokens = await res.json();
        if (!Array.isArray(tokens)) {{
          return JSON.stringify({{ error: true, message: 'reading-aids did not return an array' }});
        }}

        var requested = aids.split(',').map(function(s) {{ return s.trim(); }}).filter(Boolean);
        var hits = {{}};
        requested.forEach(function(a) {{ hits[a] = 0; }});

        // Aids only apply to words the learner has not mastered yet, so an aid with
        // zero hits is only meaningful when eligible tokens actually exist.
        var eligible = 0;
        tokens.forEach(function(t) {{
          if (t.level < 4) {{ eligible += 1; }}
          Object.keys(t.aids || {{}}).forEach(function(k) {{
            if (hits[k] !== undefined) {{ hits[k] += 1; }}
          }});
        }});

        var silentlyDead = requested.filter(function(a) {{
          return hits[a] === 0 && eligible > 0 && a !== 'levelColor';
        }});

        // Cross-check what the reader actually paints, when a lesson page is open.
        var rubyCount = document.querySelectorAll('ruby').length;

        return JSON.stringify({{
          lessonId: lessonId,
          lessonTitle: lesson.title,
          language: lesson.language,
          tokenCount: tokens.length,
          tokensBelowLevel4: eligible,
          hitsPerAid: hits,
          rubyElementsRenderedOnPage: rubyCount,
          zeroHitAids: silentlyDead,
          verdict: silentlyDead.length > 0
            ? 'FAIL: these aids returned zero annotations despite eligible tokens: ' + silentlyDead.join(', ')
            : 'PASS: every requested aid produced annotations, or no eligible tokens exist to annotate'
        }});
      }} catch (e) {{
        return JSON.stringify({{ error: true, message: e.message }});
      }}
    }})()
    """
    print(js)


if __name__ == '__main__':
    main()
