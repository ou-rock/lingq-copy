import argparse
import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')
    parser = argparse.ArgumentParser()
    parser.add_argument('--prefix', default='AUDIT-TEMP', help='title prefix identifying throwaway lessons created during the audit')
    parser.add_argument('--include-simplified', default='true', help='also delete AI-rewritten lessons whose titles end with the simplified marker')
    args = parser.parse_args()

    js = f"""
    (async function() {{
      try {{
        var prefix = {args.prefix!r};
        var includeSimplified = {args.include_simplified!r} === 'true';

        var res = await fetch('/api/lessons');
        if (!res.ok) {{
          return JSON.stringify({{ error: true, message: 'GET /api/lessons failed with ' + res.status }});
        }}
        var lessons = await res.json();

        var doomed = lessons.filter(function(l) {{
          if (l.title && l.title.indexOf(prefix) === 0) {{ return true; }}
          if (includeSimplified && l.title && l.title.indexOf('（认知极简版）') !== -1) {{ return true; }}
          return false;
        }});

        var deleted = [];
        var failed = [];
        for (var i = 0; i < doomed.length; i++) {{
          var target = doomed[i];
          var delRes = await fetch('/api/lessons/' + target.id, {{ method: 'DELETE' }});
          if (delRes.ok) {{
            deleted.push(target.title);
          }} else {{
            failed.push({{ title: target.title, status: delRes.status }});
          }}
        }}

        return JSON.stringify({{
          matched: doomed.length,
          deleted: deleted,
          failed: failed,
          verdict: failed.length === 0
            ? 'PASS: every throwaway lesson was removed'
            : 'FAIL: some throwaway lessons could not be deleted, remove them manually'
        }});
      }} catch (e) {{
        return JSON.stringify({{ error: true, message: e.message }});
      }}
    }})()
    """
    print(js)


if __name__ == '__main__':
    main()
