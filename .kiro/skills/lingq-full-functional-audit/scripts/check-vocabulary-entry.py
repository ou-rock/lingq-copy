import argparse
import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')
    parser = argparse.ArgumentParser()
    parser.add_argument('word', help='word to look up in the saved vocabulary')
    parser.add_argument('--language', default='japanese', help='target language the word belongs to')
    args = parser.parse_args()

    js = f"""
    (async function() {{
      try {{
        var word = {args.word!r};
        var lang = {args.language!r};

        var res = await fetch('/api/vocabulary/' + lang + '?perPage=1000&search=' + encodeURIComponent(word));
        if (!res.ok) {{
          return JSON.stringify({{ error: true, message: 'GET /api/vocabulary failed with ' + res.status }});
        }}
        var body = await res.json();
        var words = (body && body.words) || [];
        var entry = words.filter(function(w) {{ return w.text === word; }})[0] || null;

        if (!entry) {{
          return JSON.stringify({{
            word: word,
            found: false,
            verdict: 'FAIL: the word was not persisted to the vocabulary store'
          }});
        }}

        // Saving a definition is what promotes a new word out of level 1, so a
        // stored definition alongside level 1 means the promotion never happened.
        var hasDefinition = Array.isArray(entry.definitions) && entry.definitions.length > 0;
        var promoted = entry.level >= 2;

        return JSON.stringify({{
          word: entry.text,
          found: true,
          level: entry.level,
          definitions: entry.definitions,
          reading: entry.reading !== undefined ? entry.reading : null,
          partOfSpeech: entry.partOfSpeech !== undefined ? entry.partOfSpeech : null,
          verdict: (hasDefinition && promoted)
            ? 'PASS: definition saved and the word was promoted out of new-word status'
            : (hasDefinition
                ? 'FAIL: a definition is stored but the word is still at level 1'
                : 'FAIL: the word exists but no definition was saved')
        }});
      }} catch (e) {{
        return JSON.stringify({{ error: true, message: e.message }});
      }}
    }})()
    """
    print(js)


if __name__ == '__main__':
    main()
