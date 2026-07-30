import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')

    js = """
    (function() {
      try {
        if (!window.speechSynthesis) {
          return JSON.stringify({ error: true, message: 'speechSynthesis is unavailable in this browser' });
        }

        // Voice lists load asynchronously; a bare getVoices() right after page load
        // returns an empty array, which would read as a false failure.
        return new Promise(function(resolve) {
          var settled = false;
          var finish = function() {
            if (settled) { return; }
            settled = true;

            var voices = window.speechSynthesis.getVoices();
            var expected = {
              japanese: 'ja-JP',
              cantonese: 'zh-HK',
              german: 'de-DE',
              italian: 'it-IT',
              korean: 'ko-KR'
            };

            var rows = [];
            var missing = [];
            Object.keys(expected).forEach(function(lang) {
              var code = expected[lang];
              var exact = voices.filter(function(v) { return v.lang === code; });
              var prefix = voices.filter(function(v) {
                return v.lang.toLowerCase().indexOf(code.split('-')[0].toLowerCase()) === 0;
              });
              rows.push({
                language: lang,
                langCode: code,
                exactMatches: exact.length,
                prefixMatches: prefix.length,
                voiceName: exact.length ? exact[0].name : (prefix.length ? prefix[0].name : null)
              });
              if (exact.length === 0 && prefix.length === 0) { missing.push(lang + '(' + code + ')'); }
            });

            resolve(JSON.stringify({
              totalVoices: voices.length,
              perLanguage: rows,
              missingLanguages: missing,
              verdict: missing.length > 0
                ? 'FAIL: no installed voice matches these languages: ' + missing.join(', ')
                : 'PASS: every target language resolves to an installed voice'
            }));
          };

          window.speechSynthesis.onvoiceschanged = finish;
          if (window.speechSynthesis.getVoices().length > 0) { finish(); }
          setTimeout(finish, 2000);
        });
      } catch (e) {
        return JSON.stringify({ error: true, message: e.message });
      }
    })()
    """
    print(js)


if __name__ == '__main__':
    main()
