#!/usr/bin/env python3
"""教育部《臺灣客語辭典》六腔 ODS -> 靜態站 data/<lang>.json.gz.b64（gzip 後 base64 文字）
ODS 來源: https://hakkadict.moe.edu.tw/resource_download/
文字/音檔授權: 創用 CC 姓名標示-禁止改作 3.0 臺灣
用法: python3 build_data.py <ods目錄> <輸出目錄>
"""
import base64, io, zipfile, xml.etree.ElementTree as ET, re, json, gzip, sys, os

NS = {'table': 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
      'text': 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'}

LANGS = [('sixian', '四縣腔'), ('hailu', '海陸腔'), ('dapu', '大埔腔'),
         ('raoping', '饒平腔'), ('zhaoan', '詔安腔'), ('nansixian', '南四縣腔')]

# 調值 -> (聲調符號, 調類代號 1陰平2上3去4陰入5陽平6陽入7陽去)
# 依 ODS 聲母索引 (類別/符號/調值) 萃取驗證
TONE = {
 'sixian':    {'24': ('ˊ', '1'), '31': ('ˋ', '2'), '55': ('', '3'), '2': ('ˋ', '4'), '11': ('ˇ', '5'), '5': ('', '6')},
 'nansixian': {'24': ('ˊ', '1'), '31': ('ˋ', '2'), '55': ('', '3'), '2': ('ˋ', '4'), '11': ('ˇ', '5'), '5': ('', '6')},
 'hailu':     {'53': ('ˋ', '1'), '24': ('ˊ', '2'), '11': ('ˇ', '3'), '5': ('', '4'), '55': ('', '5'), '2': ('ˋ', '6'), '33': ('⁺', '7')},
 'dapu':      {'33': ('⁺', '1'), '31': ('ˆ', '2'), '53': ('ˋ', '3'), '21': ('ˆ', '4'), '113': ('ˇ', '5'), '54': ('ˋ', '6'), '35': ('', '3')},
 'raoping':   {'11': ('ˇ', '1'), '53': ('ˋ', '2'), '24': ('ˊ', '3'), '2': ('ˋ', '4'), '55': ('', '5'), '5': ('', '6')},
 'zhaoan':    {'11': ('ˇ', '1'), '31': ('ˆ', '2'), '55': ('', '3'), '24': ('ˊ', '4'), '53': ('ˋ', '5'), '43': ('ˋ', '6')},
}

ALT_MARKERS = ['又俗音', '小稱變調讀本調為', '小稱變調讀', '後字變調為', '特殊音',
               '又讀', '俗音', '合音', '文', '白', '特']
SYL = re.compile(r'([a-z]+)(\d*)')

def read_ods(path):
    z = zipfile.ZipFile(path)
    root = ET.fromstring(z.read('content.xml'))
    out = []
    for tr in root.iter('{%s}table-row' % NS['table']):
        cells = []
        for tc in tr.findall('table:table-cell', NS):
            rep = int(tc.get('{%s}number-columns-repeated' % NS['table'], 1))
            txt = ' '.join(''.join(n.itertext()) for n in tc.findall('.//text:p', NS))
            cells.extend([txt] * min(rep, 20))
        if any(c.strip() for c in cells):
            out.append(cells)
    return out[1:]  # 去表頭

def convert_pron(raw, lang):
    """回傳 (顯示拼音, 無調拼音, 調類數字串, 又音顯示字串)"""
    raw = raw.replace('　', ' ').strip()
    # 切主音 / 又音段
    parts = []  # (label, text)
    rest = raw
    label = ''
    while rest:
        # 找最早出現的標記（段首或空白後）
        best = None
        for m in ALT_MARKERS:
            for mm in re.finditer(re.escape(m), rest):
                s = mm.start()
                if s == 0 or rest[s-1] in ' （(':
                    if best is None or s < best[0]:
                        best = (s, m)
                    break
        if best is None:
            parts.append((label, rest)); break
        s, m = best
        if s > 0:
            parts.append((label, rest[:s].strip()))
        label = {'又讀': '又', '又俗音': '又俗', '俗音': '俗', '小稱變調讀': '小稱',
                 '小稱變調讀本調為': '小稱', '後字變調為': '後字變調',
                 '特殊音': '特', '合音': '合音', '文': '文', '白': '白', '特': '特'}[m]
        rest = rest[s+len(m):].strip(' 　0123456789.')
        if not rest:
            break
    parts = [(l, t) for l, t in parts if t and SYL.search(t)]
    if not parts:
        return '', '', '', ''

    def render(text):
        disp, plain, cats = [], [], []
        for tok in re.split(r'[\s，,；;、－\-—]+', text):
            # 連寫音節 diau53mui33 拆開
            pos = 0
            for mm in SYL.finditer(tok):
                if mm.start() != pos:
                    break
                pos = mm.end()
                syl, val = mm.group(1), mm.group(2)
                sym, cat = TONE[lang].get(val, ('', '0'))
                disp.append(syl + sym); plain.append(syl); cats.append(cat)
        return ' '.join(disp), ' '.join(plain), ''.join(cats)

    main_label, main_text = parts[0]
    disp, plain, cats = render(main_text)
    if main_label in ('文', '特'):
        disp = disp + '（' + main_label + '）'
    alts = []
    for l, t in parts[1:]:
        d, _, _ = render(t)
        if d:
            alts.append((l or '又') + ' ' + d)
    # 主音無標籤但有文/白對照時保留
    return disp, plain, cats, '；'.join(alts)

def clean(s):
    return re.sub(r'\s+', ' ', (s or '').replace('　', ' ')).strip()

def main():
    ods_dir, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    total = 0
    for lang, name in LANGS:
        rows = read_ods(os.path.join(ods_dir, name + '.ods'))
        entries = []
        for r in rows:
            r = r + [''] * (11 - len(r))
            head = clean(r[1])
            if not head:
                continue
            disp, plain, cats, alt = convert_pron(r[4], lang)
            cats_list = re.findall(r'詞目分類索引/([^\s/]+)', r[3])
            entries.append([
                head, disp, plain, cats, alt, clean(r[2]),
                clean(r[6]), clean(r[7]), clean(r[8]), clean(r[9]),
                '、'.join(dict.fromkeys(cats_list)), clean(r[10]),
            ])
        total += len(entries)
        path = os.path.join(out_dir, lang + '.json.gz.b64')
        raw = json.dumps(entries, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        gz = gzip.compress(raw, compresslevel=9)
        with open(path, 'w', encoding='ascii') as f:
            f.write(base64.encodebytes(gz).decode('ascii'))
        print(lang, len(entries), os.path.getsize(path))
    print('total', total)

if __name__ == '__main__':
    main()
