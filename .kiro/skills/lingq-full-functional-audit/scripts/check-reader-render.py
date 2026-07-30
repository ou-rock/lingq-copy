import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')

    js = """
    (function() {
      try {
        var text = document.body.innerText || '';

        // Tokens are the atoms the whole reader is built on: if tokenisation
        // produced nothing clickable, every downstream feature is dead too.
        // Word tokens carry no class or data attribute, so anchor on their
        // structure instead: each sentence row is a flex container whose direct
        // children are the token elements. Scanning the whole document would
        // miscount the header, stat chips and sidebar as words.
        var rows = Array.from(document.querySelectorAll('span')).filter(function(el) {
          var flex = el.style && el.style.flex;
          return flex && flex.indexOf('1') === 0 && el.children.length > 1;
        });

        var tokenSpans = [];
        rows.forEach(function(row) {
          Array.from(row.children).forEach(function(child) {
            if (child.tagName !== 'SPAN' && child.tagName !== 'RUBY') { return; }
            var t = child.innerText;
            if (!t || t.trim().length === 0) { return; }
            tokenSpans.push(child);
          });
        });

        var controls = {};
        ['文章', '句子', '沉浸', '认知极简', '复习'].forEach(function(label) {
          controls[label] = text.indexOf(label) !== -1;
        });

        var buttonTitles = Array.from(document.querySelectorAll('button'))
          .map(function(b) { return b.getAttribute('title'); })
          .filter(Boolean);

        // Minimalist mode deliberately hides some controls, so its state
        // explains any missing control rather than counting as a defect.
        var minimalist = null;
        try { minimalist = localStorage.getItem('minimalist-mode') === 'true'; } catch (e) { minimalist = null; }

        var pageMatch = text.match(/第\\s*(\\d+)\\s*页\\s*\\/\\s*共\\s*(\\d+)\\s*页/);
        var newWordMatch = text.match(/(\\d+)\\s*个新词/);

        var problems = [];
        if (rows.length === 0) { problems.push('no sentence rows found, reader body did not render'); }
        if (tokenSpans.length === 0) { problems.push('no clickable word tokens rendered'); }
        if (!controls['文章'] || !controls['沉浸']) { problems.push('article or immersion view control missing'); }
        if (!minimalist && !controls['句子']) { problems.push('sentence view control missing outside minimalist mode'); }

        return JSON.stringify({
          url: location.pathname,
          sentenceRowCount: rows.length,
          tokenCount: tokenSpans.length,
          sampleTokens: tokenSpans.slice(0, 8).map(function(s) { return s.innerText; }),
          viewControlsPresent: controls,
          buttonTitles: buttonTitles,
          minimalistMode: minimalist,
          pagination: pageMatch ? { current: Number(pageMatch[1]), total: Number(pageMatch[2]) } : null,
          newWordsShown: newWordMatch ? Number(newWordMatch[1]) : null,
          problems: problems,
          verdict: problems.length > 0
            ? 'FAIL: ' + problems.join('; ')
            : 'PASS: reader rendered tokens and its expected view controls'
        });
      } catch (e) {
        return JSON.stringify({ error: true, message: e.message });
      }
    })()
    """
    print(js)


if __name__ == '__main__':
    main()
