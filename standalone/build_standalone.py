# -*- coding: utf-8 -*-
import json
import os
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APP = ROOT.parent
SRC = APP / 'sample_banks' / '注册会计师经济法 第1-12章 课堂测试题库.json'
CSS = APP / 'static' / 'style.css'
JS = ROOT / 'standalone.js'
TPL = ROOT / 'template.html'
OUT_DIR = APP / 'dist'
OUT_HTML = OUT_DIR / '注册会计师经济法_刷题工具.html'
OUT_TXT = OUT_DIR / '使用说明.txt'
MAX_CHAPTER = int(os.environ.get('MAX_CHAPTER', '8'))
TYPE_ORDER = ['判断题', '单选题', '多选题', '填空题', '简答题', '案例分析题']

TYPE_MAP = {
    '判断题': '判断题',
    '单项选择题': '单选题',
    '多项选择题': '多选题',
    '填空题': '填空题',
    '简答题': '简答题',
    '综合题': '综合题',
    '案例分析题': '案例分析题',
}
OPTION_RE = re.compile(r'^\s*([A-E])\s*[.、．)]\s*(.*)$', re.S)


def normalize(item, idx):
    section = str(item.get('section') or '')
    qtype = TYPE_MAP.get(section, '简答题')
    stem = str(item.get('stem') or '').strip()
    case = str(item.get('case') or '').strip()
    if case:
        stem = f'【案例材料】{case}\n\n【问题】{stem}'
    opts = []
    for oi, raw in enumerate(item.get('options') or []):
        raw = str(raw).strip()
        m = OPTION_RE.match(raw)
        if m:
            opts.append({'k': m.group(1).upper(), 't': m.group(2).strip()})
        elif raw:
            opts.append({'k': chr(65 + oi), 't': raw})
    answer = str(item.get('answer') or '').strip()
    if qtype == '判断题':
        answer = '对' if answer in ('正确', '对', '√', 'T', 'true', 'TRUE') else '错'
    elif qtype in ('单选题', '多选题'):
        answer = re.sub(r'[，,、\s]', '', answer).upper()
        answer = ''.join(sorted(set(c for c in answer if c in 'ABCDE')))
    else:
        answer = re.sub(r'^\s*参考答案\s*[:：]\s*', '', answer)
    return {
        'id': idx,
        'ch': int(item.get('chapter') or 0),
        'sec': qtype,
        'q': stem,
        'opts': opts,
        'a': answer,
        'ex': str(item.get('analysis') or '').strip(),
    }


def main():
    data = json.loads(SRC.read_text(encoding='utf-8'))
    data = [q for q in data if int(q.get('chapter') or 0) <= MAX_CHAPTER]
    questions = [normalize(q, i + 1) for i, q in enumerate(data)]
    questions = [q for q in questions if q['q']]
    payload = json.dumps(questions, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    html = TPL.read_text(encoding='utf-8')
    html = html.replace('/*__CSS__*/', CSS.read_text(encoding='utf-8'))
    html = html.replace('/*__DATA__*/', payload)
    html = html.replace('/*__JS__*/', JS.read_text(encoding='utf-8'))
    n = len(questions)
    html = html.replace('/*__ALL_COUNT__*/', str(n))
    counts = Counter(q['sec'] for q in questions)
    type_line = '、'.join(f'{t} {counts[t]}' for t in TYPE_ORDER if counts[t])
    objective = sum(counts[t] for t in ('判断题', '单选题', '多选题'))
    subjective = n - objective
    html = html.replace('第 1—12 章', f'第 1—{MAX_CHAPTER} 章')
    html = html.replace('· 12 章', f'· {MAX_CHAPTER} 章')
    html = html.replace('445', str(n))
    html = html.replace('295 题（自动判分）', f'{objective} 题（自动判分）')
    html = html.replace('150 题（参考答案自评）', f'{subjective} 题（参考答案自评）')
    html = html.replace(
        '<title>注册会计师经济法 · 刷题工具</title>',
        f'<title>注册会计师经济法 · 刷题工具（第1-{MAX_CHAPTER}章）</title>',
    )
    OUT_DIR.mkdir(exist_ok=True)
    OUT_HTML.write_text(html, encoding='utf-8')

    guide = f'''注册会计师经济法 · 离线刷题工具（第1-{MAX_CHAPTER}章）

【怎么用】
1. 把“注册会计师经济法_刷题工具.html”保存到电脑。
2. 双击文件，用 Edge / Chrome 浏览器打开。
3. 选择章节、题型、题量和模式，点“开始这套题”。
4. 题型可以多选，例如同时选“判断题 + 单选题 + 多选题 + 填空题”。
5. 题量可选 5 / 10 / 20 / 30 / 50 / 100 / 150 / 200，也可以选“全部题目”。

【题库】
- 第1—{MAX_CHAPTER}章，共 {n} 题。
- {type_line}。
- 客观题 {objective} 题（自动判分）；主观题 {subjective} 题（参考答案自评）。
- 主观题先写答案，再点“查看参考答案”，最后自评“我答对了 / 没答对”。

【记录】
- 错题、正确率、已掌握状态保存在当前浏览器本地。
- 换电脑、换浏览器或清除浏览器数据后，记录会重新开始。
- 在页面右上角点“清空记录”可以重置。

【发给同学】
直接把这一个 HTML 文件发过去即可，不需要安装 Python，也不需要联网。
建议让同学保存到电脑后用 Edge/Chrome 打开，不要用微信内置浏览器直接预览。
'''
    OUT_TXT.write_text(guide, encoding='utf-8')
    print('wrote', OUT_HTML, len(html), 'chars')
    print('wrote', OUT_TXT)
    print('chapters 1-%d, questions %d' % (MAX_CHAPTER, n))
    print('types', dict(counts))


if __name__ == '__main__':
    main()
