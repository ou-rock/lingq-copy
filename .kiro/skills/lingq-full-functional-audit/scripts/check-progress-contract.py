import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')

    js = """
    (async function() {
      try {
        var listRes = await fetch('/api/lessons');
        if (!listRes.ok) {
          return JSON.stringify({ error: true, message: 'GET /api/lessons failed with ' + listRes.status });
        }
        var lessons = await listRes.json();
        if (!Array.isArray(lessons) || lessons.length === 0) {
          return JSON.stringify({ error: true, message: 'no lessons available to check progress against' });
        }

        var probe = lessons.filter(function(l) {
          return typeof l.progress === 'number' && l.progress > 0;
        }).sort(function(a, b) { return b.progress - a.progress; })[0] || lessons[0];

        var statsRes = await fetch('/api/stats/lessons/' + probe.id);
        var stats = statsRes.ok ? await statsRes.json() : null;

        var listValue = probe.progress;
        var statsValue = stats ? stats.progress : null;

        // A lesson with known words must not report progress as a bare 0-1 fraction
        // while the stats endpoint reports the same thing as a 0-100 percentage.
        var listUnit = listValue !== null && listValue <= 1 ? 'fraction(0-1)' : 'percent(0-100)';
        var statsUnit = statsValue === null ? null : (statsValue <= 1 ? 'fraction(0-1)' : 'percent(0-100)');
        var ratio = (statsValue && listValue) ? Math.round((statsValue / listValue) * 10) / 10 : null;

        // Read what the UI actually renders, when the lesson list is on screen.
        var renderedPercents = Array.from(document.querySelectorAll('a'))
          .map(function(a) {
            var m = a.innerText.match(/(\\d+)%\\s*已掌握/);
            return m ? Number(m[1]) : null;
          })
          .filter(function(v) { return v !== null; });

        return JSON.stringify({
          probeLessonId: probe.id,
          probeLessonTitle: probe.title,
          knownWords: probe.knownWords !== undefined ? probe.knownWords : (stats ? stats.knownWords : null),
          totalWords: probe.totalWords !== undefined ? probe.totalWords : (stats ? stats.totalWords : null),
          listEndpointProgress: listValue,
          listEndpointUnit: listUnit,
          statsEndpointProgress: statsValue,
          statsEndpointUnit: statsUnit,
          unitsAgree: statsUnit === null ? null : listUnit === statsUnit,
          scaleRatio: ratio,
          renderedPercentsOnPage: renderedPercents,
          verdict: (statsUnit !== null && listUnit !== statsUnit)
            ? 'FAIL: the two endpoints disagree on units, the frontend renders one of them as a percentage'
            : 'PASS: both endpoints report progress in the same unit'
        });
      } catch (e) {
        return JSON.stringify({ error: true, message: e.message });
      }
    })()
    """
    print(js)


if __name__ == '__main__':
    main()
