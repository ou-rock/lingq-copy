import argparse
import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')
    parser = argparse.ArgumentParser()
    parser.add_argument('lesson_id', help='lesson id whose stored phrases are inspected')
    args = parser.parse_args()

    js = f"""
    (async function() {{
      try {{
        var lessonId = {args.lesson_id!r};

        // An unknown lesson id returns an empty phrase list, which would read as
        // a clean pass. Confirm the lesson exists before judging its phrases.
        var lessonRes = await fetch('/api/lessons/' + lessonId);
        if (!lessonRes.ok) {{
          return JSON.stringify({{ error: true, message: 'lesson ' + lessonId + ' not found (' + lessonRes.status + ')' }});
        }}

        var res = await fetch('/api/phrases/' + lessonId);
        if (!res.ok) {{
          return JSON.stringify({{ error: true, message: 'GET /api/phrases failed with ' + res.status }});
        }}
        var phrases = await res.json();
        if (!Array.isArray(phrases)) {{
          return JSON.stringify({{ error: true, message: 'phrases endpoint did not return an array' }});
        }}

        // Same text at the same span is the same phrase, so more than one row
        // for a key means the write path lacks a uniqueness guard.
        var seen = {{}};
        phrases.forEach(function(p) {{
          var key = p.text + '@' + p.startPosition + '-' + p.endPosition;
          seen[key] = (seen[key] || 0) + 1;
        }});

        var duplicates = Object.keys(seen)
          .filter(function(k) {{ return seen[k] > 1; }})
          .map(function(k) {{ return {{ phrase: k, rowCount: seen[k] }}; }});

        return JSON.stringify({{
          lessonId: lessonId,
          storedPhraseCount: phrases.length,
          distinctPhraseCount: Object.keys(seen).length,
          duplicates: duplicates,
          verdict: duplicates.length > 0
            ? 'FAIL: duplicate phrase rows share an identical text and span, uniqueness constraint is missing'
            : 'PASS: every stored phrase occupies a distinct text and span'
        }});
      }} catch (e) {{
        return JSON.stringify({{ error: true, message: e.message }});
      }}
    }})()
    """
    print(js)


if __name__ == '__main__':
    main()
