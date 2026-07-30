import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')

    js = """
    (async function() {
      try {
        var res = await fetch('/api/lessons');
        if (!res.ok) {
          return JSON.stringify({ error: true, message: 'GET /api/lessons failed with ' + res.status });
        }
        var lessons = await res.json();
        if (!Array.isArray(lessons) || lessons.length === 0) {
          return JSON.stringify({ error: true, message: 'no lessons exist, import one before auditing' });
        }

        // Pick one representative lesson per language: the richest one, since a
        // lesson with more words exercises tokenisation and aids more thoroughly.
        var byLanguage = {};
        lessons.forEach(function(l) {
          var current = byLanguage[l.language];
          var size = l.totalWords || 0;
          if (!current || size > current.totalWords) {
            byLanguage[l.language] = { lessonId: l.id, title: l.title, totalWords: size };
          }
        });

        // Aids only make sense per language; pair each language with the ones that apply.
        var aidsByLanguage = {
          japanese: 'levelColor,furigana,posHighlight',
          cantonese: 'levelColor,jyutping',
          korean: 'levelColor,romanization',
          german: 'levelColor,morpheme,bionic',
          italian: 'levelColor,morpheme,bionic'
        };

        var targets = Object.keys(byLanguage).map(function(lang) {
          return {
            language: lang,
            lessonId: byLanguage[lang].lessonId,
            title: byLanguage[lang].title,
            totalWords: byLanguage[lang].totalWords,
            applicableAids: aidsByLanguage[lang] || 'levelColor'
          };
        });

        // Words that already carry a definition are the valid inputs for the
        // vocabulary entry check, which otherwise has no discoverable parameter.
        var wordsWithDefinitions = [];
        for (var i = 0; i < targets.length; i++) {
          var lang = targets[i].language;
          var vres = await fetch('/api/vocabulary/' + lang + '?perPage=1000');
          if (!vres.ok) { continue; }
          var vbody = await vres.json();
          var words = (vbody && vbody.words) || [];
          var defined = words.filter(function(w) {
            return Array.isArray(w.definitions) && w.definitions.length > 0 && w.definitions[0];
          });
          if (defined.length > 0) {
            wordsWithDefinitions.push({
              language: lang,
              word: defined[0].text,
              level: defined[0].level,
              definitionCount: defined.length
            });
          }
        }

        return JSON.stringify({
          lessonCount: lessons.length,
          representativeLessons: targets,
          wordsWithDefinitions: wordsWithDefinitions,
          verdict: 'PASS: audit targets resolved'
        });
      } catch (e) {
        return JSON.stringify({ error: true, message: e.message });
      }
    })()
    """
    print(js)


if __name__ == '__main__':
    main()
