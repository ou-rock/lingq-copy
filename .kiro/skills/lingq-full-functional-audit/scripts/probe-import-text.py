import argparse
import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')
    parser = argparse.ArgumentParser()
    parser.add_argument('text', help='sample text to import as a throwaway lesson')
    parser.add_argument('--language', default='korean', help='target language for the sample lesson')
    parser.add_argument('--title', default='AUDIT-TEMP-text-import', help='lesson title, keep the AUDIT-TEMP prefix so cleanup can find it')
    args = parser.parse_args()

    js = f"""
    (async function() {{
      try {{
        var form = new FormData();
        form.append('format', 'txt');
        form.append('language', {args.language!r});
        form.append('title', {args.title!r});
        form.append('text', {args.text!r});

        var res = await fetch('/api/lessons', {{ method: 'POST', body: form }});
        var body = await res.json().catch(function() {{ return {{}}; }});

        if (!res.ok) {{
          return JSON.stringify({{
            error: true,
            message: 'import rejected with ' + res.status + ': ' + (body.error || body.message || 'no message')
          }});
        }}

        // Tokenisation is the point of importing, so a lesson with zero tokens
        // is a failed import even though the row was created.
        var detailRes = await fetch('/api/lessons/' + body.id);
        var detail = detailRes.ok ? await detailRes.json() : null;
        var tokenCount = detail && Array.isArray(detail.tokens) ? detail.tokens.length : 0;

        return JSON.stringify({{
          createdLessonId: body.id,
          title: body.title,
          language: body.language,
          tokenCount: tokenCount,
          titleRoundTrippedIntact: body.title === {args.title!r},
          verdict: (body.id && tokenCount > 0)
            ? 'PASS: lesson created and tokenised'
            : 'FAIL: lesson row created but no tokens were produced'
        }});
      }} catch (e) {{
        return JSON.stringify({{ error: true, message: e.message }});
      }}
    }})()
    """
    print(js)


if __name__ == '__main__':
    main()
