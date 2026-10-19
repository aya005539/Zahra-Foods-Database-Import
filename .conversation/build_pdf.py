from pathlib import Path
import re, html

source = Path("attached_assets/Pasted--Zahra-Foods-Traceability-Production-Management--179240_1792403665579.txt").read_text()
lines = source.splitlines()
def inline(s):
    s = html.escape(s)
    s = re.sub(r'\*\*(.*?)\*\*', r'<strong>\1</strong>', s)
    return re.sub(r'[A-Za-z][A-Za-z0-9_]*(?:[ /&amp;—,-]+[A-Za-z0-9][A-Za-z0-9_]*)*', lambda m: '<bdi dir="ltr">'+m.group()+'</bdi>', s) if '<strong>' not in s else s

headings = [x[3:] for x in lines if re.match(r'^## \d+\.', x)]
out = []
i = 3
section = 0
while i < len(lines):
    s = lines[i].strip()
    if not s or s == '---':
        i += 1
        continue
    if s.startswith('|'):
        rows = []
        while i < len(lines) and lines[i].strip().startswith('|'):
            row = lines[i].strip()
            if not re.match(r'^\|[\s:|-]+\|$', row):
                rows.append([x.strip() for x in row.strip('|').split('|')])
            i += 1
        out.append('<table><thead><tr>'+''.join('<th>'+inline(x)+'</th>' for x in rows[0])+'</tr></thead><tbody>')
        for row in rows[1:]:
            out.append('<tr>'+''.join('<td>'+inline(x)+'</td>' for x in row)+'</tr>')
        out.append('</tbody></table>')
        continue
    m = re.match(r'^(#{2,4}) (.*)', s)
    if m:
        level = len(m[1])
        ident = ''
        if level == 2:
            section += 1
            ident = f' id="section-{section}"'
        out.append(f'<h{level}{ident}>{inline(m[2])}</h{level}>')
        i += 1
        continue
    if s.startswith('- ') or re.match(r'^\d+\. ', s):
        ordered = not s.startswith('- ')
        tag = 'ol' if ordered else 'ul'
        out.append('<'+tag+'>')
        pattern = r'^\d+\. ' if ordered else r'^- '
        while i < len(lines) and re.match(pattern, lines[i].strip()):
            out.append('<li>'+inline(re.sub(pattern, '', lines[i].strip()))+'</li>')
            i += 1
        out.append('</'+tag+'>')
        continue
    cls = 'label' if s.endswith(':') and len(s)<100 else ''
    out.append(f'<p class="{cls}">{inline(s)}</p>')
    i += 1

css = """
@page {size:A4; margin:18mm 17mm 19mm;
 @bottom-right {content:"ZAHRA FOODS";font-size:8pt;color:#638077;font-family:Arial;}
 @bottom-left {content:counter(page);font-size:9pt;color:#638077;font-family:Arial;}}
*{box-sizing:border-box} body{font-family:"DejaVu Sans",sans-serif;color:#21332f;font-size:10pt;line-height:1.85;margin:0}
h2{font-size:17pt;color:#136653;border-bottom:2px solid #caa768;padding-bottom:8px;margin:24px 0 14px;break-after:avoid}
h3{font-size:12pt;color:#136653;margin:19px 0 7px;break-after:avoid}
h4{font-size:10.5pt;margin:16px 0 6px;color:#795b24;break-after:avoid}
p{margin:7px 0;orphans:3;widows:3} .label{font-weight:bold;break-after:avoid;margin-bottom:2px}
ul,ol{padding-right:23px;margin:5px 0 12px} li{margin:3px 0;break-inside:avoid}
table{border-collapse:collapse;width:100%;margin:12px 0 18px;font-size:8.5pt;table-layout:auto;break-inside:avoid}
th{background:#166651;color:white;font-weight:bold;text-align:right}
th,td{padding:7px 9px;border:1px solid #d7e2dc;overflow-wrap:anywhere;vertical-align:top}
tr:nth-child(even){background:#f0f5f1}tr{break-inside:avoid}thead{display:table-header-group}
bdi{unicode-bidi:isolate}strong{color:#125c49}a{color:inherit;text-decoration:none}
.cover{height:247mm;break-after:page;position:relative;padding:30mm 8mm 0;border-top:6px solid #166651}
.brand{font-size:40pt;color:#145c48;font-weight:bold;line-height:1.3;direction:ltr;text-align:right}
.english{font-size:15pt;direction:ltr;text-align:right;color:#718077;margin-top:12px}
.cover h1{font-size:29pt;line-height:1.65;margin-top:28mm;color:#145c48}
.subtitle{font-size:15pt;line-height:2;color:#556b61;max-width:135mm}
.rule{width:30mm;height:4px;background:#caa768;margin:15mm 0}
.cover-bottom{position:absolute;bottom:12mm;right:8mm;color:#6b7d73;font-size:10pt}
.toc{break-after:page;padding-top:9mm}.toc h2{margin-top:0}
.toc a{display:block;border-bottom:1px solid #d9e4dc;padding:8px 0;font-size:11pt}
"""
cover = """<section class="cover"><div class="brand">Zahra Foods</div><div class="english">Traceability &amp; Production Management</div><h1>نظام التتبع<br>وإدارة الإنتاج</h1><div class="rule"></div><p class="subtitle">تحليل التحدي، خطة الحل، قاعدة البيانات،<br>وتوزيع مهام الفريق</p><div class="cover-bottom">وثيقة تخطيط المشروع • النسخة الأولية MVP</div></section>"""
toc = '<section class="toc"><h2>فهرس المحتويات</h2>'+''.join(f'<a href="#section-{i+1}">{inline(h)}</a>' for i,h in enumerate(headings))+'</section>'
Path('output').mkdir(exist_ok=True)
Path('output/zahra-foods.html').write_text('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>Zahra Foods — خطة المشروع</title><style>'+css+'</style></head><body>'+cover+toc+''.join(out)+'</body></html>')
print("Sections:", section, "Tables:", sum(1 for x in out if x.startswith('<table')))
