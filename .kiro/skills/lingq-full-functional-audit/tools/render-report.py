"""Render the audit findings JSON into a printable HTML report.

This is a local reporting helper, not a browser-act JS wrapper: it reads a
findings file and writes HTML. Convert the HTML to PDF with headless Edge or
Chrome, for example:

  msedge.exe --headless --disable-gpu --no-pdf-header-footer \
    --print-to-pdf="<out>.pdf" "file:///<abs path to>.html"
"""

import argparse
import html
import json
import sys
from datetime import date
from pathlib import Path

SEVERITY_LABEL = {'P1': 'P1', 'P2': 'P2', 'P3': 'P3', 'ENV': '环境'}
RESULT_CLASS = {'PASS': 'pass', 'FAIL': 'fail', 'PARTIAL': 'warn', 'ENV': 'warn', 'INCONCLUSIVE': 'warn'}
RESULT_LABEL = {'PASS': '通过', 'FAIL': '未通过', 'PARTIAL': '部分', 'ENV': '环境受限', 'INCONCLUSIVE': '待复验'}

CSS = """
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
body { font-family: "Microsoft YaHei", "Segoe UI", sans-serif; font-size: 10pt;
       line-height: 1.55; color: #23282e; margin: 0; }
h1 { font-size: 20pt; margin: 0 0 4px; }
h2 { font-size: 13pt; margin: 22px 0 8px; padding-bottom: 4px;
     border-bottom: 2px solid #2f6feb; }
h3 { font-size: 11pt; margin: 14px 0 6px; }
.sub { color: #5b6570; font-size: 9pt; margin-bottom: 2px; }
.meta { background: #f4f6f9; border: 1px solid #dfe4ea; border-radius: 4px;
        padding: 10px 12px; margin: 12px 0 4px; font-size: 9pt; }
.meta table { width: 100%; border-collapse: collapse; }
.meta td { padding: 2px 6px; vertical-align: top; }
.meta td:first-child { width: 88px; color: #5b6570; white-space: nowrap; }
table.grid { width: 100%; border-collapse: collapse; margin: 8px 0 4px; font-size: 8.6pt; }
table.grid th { background: #eef2f7; text-align: left; font-weight: 600;
                border: 1px solid #d3dae2; padding: 5px 6px; }
table.grid td { border: 1px solid #d3dae2; padding: 5px 6px; vertical-align: top; }
code { font-family: Consolas, monospace; font-size: 8.2pt; background: #f1f3f6;
       padding: 1px 3px; border-radius: 2px; }
.pass { color: #1c7c3c; font-weight: 600; white-space: nowrap; }
.fail { color: #b3261e; font-weight: 600; white-space: nowrap; }
.warn { color: #9a6400; font-weight: 600; white-space: nowrap; }
.sev { color: #fff; padding: 1px 6px; border-radius: 3px; font-size: 8pt; white-space: nowrap; }
.sev-P1 { background: #b3261e; } .sev-P2 { background: #c76b00; }
.sev-P3 { background: #6b7684; } .sev-ENV { background: #6b7684; }
.cards { display: flex; gap: 8px; margin: 10px 0; }
.card { flex: 1; border: 1px solid #dfe4ea; border-radius: 4px; padding: 8px 10px; text-align: center; }
.card .n { font-size: 17pt; font-weight: 700; display: block; }
.card .l { font-size: 8pt; color: #5b6570; }
.finding { border: 1px solid #dfe4ea; border-left: 4px solid #b3261e; border-radius: 3px;
           padding: 9px 12px; margin: 10px 0; page-break-inside: avoid; }
.finding.P2 { border-left-color: #c76b00; }
.finding.P3, .finding.ENV { border-left-color: #6b7684; }
.finding h4 { margin: 0 0 6px; font-size: 10.5pt; }
.finding dt { font-weight: 600; color: #5b6570; font-size: 8.5pt; margin-top: 5px; }
.finding dd { margin: 1px 0 0; font-size: 9pt; }
.note { background: #fff8e6; border: 1px solid #ecd9a4; border-radius: 3px;
        padding: 8px 11px; font-size: 9pt; margin: 10px 0; }
footer { margin-top: 20px; padding-top: 8px; border-top: 1px solid #dfe4ea;
         font-size: 8pt; color: #7a8492; }
.pb { page-break-before: always; }
"""


def esc(value):
    return html.escape(str(value if value is not None else ''))


def render_meta(meta):
    rows = ''.join(
        '<tr><td>%s</td><td>%s</td></tr>' % (esc(k), esc(v))
        for k, v in meta.items()
    )
    return '<div class="meta"><table>%s</table></div>' % rows


def render_summary(checks):
    counts = {'PASS': 0, 'FAIL': 0, 'other': 0}
    for c in checks:
        result = c.get('result', '').upper()
        if result in counts:
            counts[result] += 1
        else:
            counts['other'] += 1

    cards = [
        (len(checks), '点检项', None),
        (counts['PASS'], '通过', '#1c7c3c'),
        (counts['FAIL'], '未通过', '#b3261e'),
        (counts['other'], '部分/受限', '#9a6400'),
    ]
    html_cards = ''.join(
        '<div class="card"><span class="n"%s>%s</span><span class="l">%s</span></div>' % (
            (' style="color:%s"' % color) if color else '', esc(n), esc(label))
        for n, label, color in cards
    )
    return '<div class="cards">%s</div>' % html_cards


def render_checks(checks):
    groups = {}
    for c in checks:
        groups.setdefault(c.get('module', '未分组'), []).append(c)

    out = []
    for module, items in groups.items():
        out.append('<h3>%s</h3>' % esc(module))
        out.append(
            '<table class="grid"><tr>'
            '<th style="width:26px">#</th><th style="width:120px">功能点</th>'
            '<th>点检步骤</th><th style="width:150px">期望结果</th>'
            '<th style="width:52px">结果</th><th style="width:130px">实际</th></tr>'
        )
        for item in items:
            result = item.get('result', '').upper()
            out.append(
                '<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td>'
                '<td class="%s">%s</td><td>%s</td></tr>' % (
                    esc(item.get('id')),
                    esc(item.get('feature')),
                    esc(item.get('steps')),
                    esc(item.get('expected')),
                    RESULT_CLASS.get(result, 'warn'),
                    RESULT_LABEL.get(result, result),
                    esc(item.get('actual')),
                )
            )
        out.append('</table>')
    return '\n'.join(out)


def render_findings(findings):
    out = ['<h2 class="pb">三、缺陷清单</h2>']
    for f in findings:
        sev = f.get('severity', 'P3').upper()
        out.append('<div class="finding %s">' % esc(sev))
        out.append('<h4><span class="sev sev-%s">%s</span> %s · %s</h4>' % (
            esc(sev), esc(SEVERITY_LABEL.get(sev, sev)), esc(f.get('id')), esc(f.get('title'))))
        out.append('<dl>')
        for label, key in [('点检步骤', 'steps'), ('期望结果', 'expected'),
                           ('实际结果', 'actual'), ('根因', 'root_cause'),
                           ('修复方向', 'fix')]:
            if f.get(key):
                out.append('<dt>%s</dt><dd>%s</dd>' % (esc(label), esc(f[key])))
        out.append('</dl></div>')
    return '\n'.join(out)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('findings', help='path to the findings JSON file')
    parser.add_argument('--out', required=True, help='path of the HTML report to write')
    args = parser.parse_args()

    findings_path = Path(args.findings)
    if not findings_path.exists():
        print('error: findings file not found: %s' % findings_path, file=sys.stderr)
        return 1

    try:
        data = json.loads(findings_path.read_text(encoding='utf-8'))
    except json.JSONDecodeError as exc:
        print('error: findings file is not valid JSON (%s): %s' % (findings_path, exc), file=sys.stderr)
        return 1
    checks = data.get('checks', [])
    findings = data.get('findings', [])
    meta = data.get('meta', {})
    meta.setdefault('点检日期', date.today().isoformat())

    parts = [
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">',
        '<title>%s</title><style>%s</style></head><body>' % (
            esc(data.get('title', 'LingQ 全功能点检报告')), CSS),
        '<h1>%s</h1>' % esc(data.get('title', 'LingQ 语言学习器 — 全功能点检报告')),
        '<div class="sub">%s</div>' % esc(data.get('subtitle', 'Functional Audit Report')),
        render_meta(meta),
        '<h2>一、结论摘要</h2>',
        render_summary(checks),
    ]
    for para in data.get('summary', []):
        parts.append('<p>%s</p>' % esc(para))
    if data.get('note'):
        parts.append('<div class="note">%s</div>' % esc(data['note']))

    parts.append('<h2>二、点检明细</h2>')
    parts.append(render_checks(checks))

    if findings:
        parts.append(render_findings(findings))

    if data.get('limitations'):
        parts.append('<h2>四、点检方法与局限</h2>')
        for para in data['limitations']:
            parts.append('<p>%s</p>' % esc(para))

    parts.append('<footer>%s</footer></body></html>' % esc(
        data.get('footer', 'LingQ 全功能点检报告 · browser-act 驱动')))

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text('\n'.join(parts), encoding='utf-8')

    print('report written: %s (%d checks, %d findings)' % (out_path, len(checks), len(findings)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
