import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')

    js = """
    (async function() {
      try {
        var out = {
          frontendOrigin: location.origin,
          currentPath: location.pathname,
          backendReachable: false,
          lessonCount: null,
          languages: [],
          message: null
        };

        var res = await fetch('/api/lessons');
        out.backendReachable = res.ok;

        if (!res.ok) {
          out.message = 'backend responded ' + res.status;
          return JSON.stringify(out);
        }

        var lessons = await res.json();
        if (!Array.isArray(lessons)) {
          return JSON.stringify({ error: true, message: 'GET /api/lessons did not return an array' });
        }

        out.lessonCount = lessons.length;
        out.languages = Array.from(new Set(lessons.map(function(l) { return l.language; }))).sort();

        if (lessons.length === 0) {
          out.message = 'backend is up but no lessons exist - import a sample lesson before auditing';
        }

        return JSON.stringify(out);
      } catch (e) {
        return JSON.stringify({ error: true, message: e.message });
      }
    })()
    """
    print(js)


if __name__ == '__main__':
    main()
