# -*- coding: utf-8 -*-
"""Question-bank parser for the local quiz app.

Supports .docx and plain text. Legacy .doc is converted through Microsoft Word
on Windows when available.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

ANSWER_RE = re.compile(r'^\s*(?:【答案】|答案\s*[:：]|正确答案\s*[:：])\s*(.*)$')
OPTION_RE = re.compile(r'^\s*([A-Ea-e])\s*[.、．)]\s*(.*)$')
NUMBER_RE = re.compile(r'^\s*(\d+)\s*[、.．)]\s*(.*)$')
CHAPTER_RE = re.compile(r'^\s*第\s*([0-9一二三四五六七八九十]+)\s*章')
SECTION_RE = re.compile(r'^\s*[一二三四五六七八九十]+\s*、')
EXPLAIN_RE = re.compile(r'^\s*(?:答案解析|解析)\s*[:：]\s*(.*)$')
DIFF_RE = re.compile(r'^\s*难易程度\s*[:：]\s*(.*)$')
TYPE_RE = re.compile(r'^\s*题型\s*[:：]\s*(.*)$')

BOILERPLATE_PATTERNS = [
    r'^使用说明',
    r'^综述[：:]',
    r'^支持录入',
    r'^备注[：:]',
    r'^录入说明',
    r'^同一试题',
    r'^难易程度、答案解析、题型',
    r'^题目中的文本',
    r'^试题与试题',
    r'^单选、多选题答案',
    r'^填空题的空缺处',
    r'^判断题答案',
    r'^示例如下',
    r'^第\s*\d+\s*/\s*\d+\s*页$',
]

INSTRUCTION_HINTS = (
    '录入说明', '支持录入', '同一试题', '示例如下', '使用说明',
    '填空题的空缺处', '判断题答案用', '单选、多选题答案',
    '难易程度、答案解析、题型', '题目中的文本',
)


def _clean(s: str) -> str:
    s = s.replace('\u00a0', ' ').replace('\u3000', ' ')
    s = re.sub(r'[ \t]+', ' ', s)
    return s.strip()


def _is_boilerplate(s: str) -> bool:
    if not s:
        return True
    for pat in BOILERPLATE_PATTERNS:
        if re.search(pat, s):
            return True
    if any(h in s for h in INSTRUCTION_HINTS) and len(s) < 120:
        return True
    return False


def _iter_docx_blocks(doc: Document):
    body = doc.element.body
    for child in body.iterchildren():
        if child.tag == qn('w:p'):
            yield Paragraph(child, doc)
        elif child.tag == qn('w:tbl'):
            yield Table(child, doc)


def _docx_lines(data: bytes) -> list[str]:
    doc = Document(io.BytesIO(data))
    lines: list[str] = []
    for block in _iter_docx_blocks(doc):
        if isinstance(block, Paragraph):
            for line in block.text.splitlines():
                t = _clean(line)
                if t:
                    lines.append(t)
        else:
            for row in block.rows:
                cells = []
                for cell in row.cells:
                    for p in cell.paragraphs:
                        for line in p.text.splitlines():
                            t = _clean(line)
                            if t:
                                cells.append(t)
                if cells:
                    # Keep cell order; de-duplicate adjacent identical cells
                    # (merged cells can repeat the same text).
                    merged = []
                    for c in cells:
                        if not merged or merged[-1] != c:
                            merged.append(c)
                    lines.extend(merged)
    return lines


def _doc_lines(data: bytes) -> list[str]:
    """Convert legacy .doc through Word COM on Windows, then read .docx."""
    if os.name != 'nt':
        raise ValueError('旧版 .doc 需要 Windows + Microsoft Word，请先另存为 .docx 再上传。')
    try:
        import pythoncom
        import win32com.client
    except Exception as exc:  # pragma: no cover - depends on host
        raise ValueError('缺少 Word 转换组件，请把 .doc 另存为 .docx 再上传。') from exc

    fd, src = tempfile.mkstemp(suffix='.doc')
    os.close(fd)
    fd, dst = tempfile.mkstemp(suffix='.docx')
    os.close(fd)
    try:
        Path(src).write_bytes(data)
        pythoncom.CoInitialize()
        word = win32com.client.DispatchEx('Word.Application')
        word.Visible = False
        word.DisplayAlerts = 0
        try:
            doc = word.Documents.Open(src, False, True)
            doc.SaveAs2(dst, 16)
            doc.Close(0)
        finally:
            try:
                word.Quit()
            except Exception:
                pass
        return _docx_lines(Path(dst).read_bytes())
    finally:
        pythoncom.CoUninitialize()
        for p in (src, dst):
            try:
                os.remove(p)
            except OSError:
                pass


def _looks_like_question_start(line: str, next_line: str = '') -> bool:
    if not line:
        return False
    if NUMBER_RE.match(line):
        return True
    if re.search(r'[（(]\s*[）)]\s*$', line):
        return True
    if len(line) >= 10 and line.endswith(('？', '?')):
        return True
    if len(line) >= 10 and OPTION_RE.match(next_line or ''):
        return True
    return False


def _split_inline_options(text: str) -> tuple[str, list[dict[str, str]]]:
    # Split at A./B./C. markers that are preceded by whitespace or start.
    parts = re.split(r'(?=(?:^|\s)[A-E]\s*[.、．)])', text)
    if len(parts) < 2:
        return text, []
    stem = parts[0].strip()
    opts = []
    for part in parts[1:]:
        m = re.match(r'^\s*([A-E])\s*[.、．)]\s*(.*)$', part, re.S)
        if m:
            opts.append({'key': m.group(1).upper(), 'text': _clean(m.group(2))})
    return stem, opts


def _parse_block(buf: list[str], chapter: str) -> dict[str, Any] | None:
    lines = []
    for raw in buf:
        s = _clean(raw)
        if not s or _is_boilerplate(s):
            continue
        if SECTION_RE.match(s):
            continue
        lines.append(s)
    if not lines:
        return None

    # Find first option line; everything before is the stem.
    opt_start = None
    for i, s in enumerate(lines):
        if OPTION_RE.match(s):
            opt_start = i
            break

    if opt_start is None:
        joined = ' '.join(lines)
        stem, options = _split_inline_options(joined)
    else:
        stem = ' '.join(lines[:opt_start])
        options = []
        for s in lines[opt_start:]:
            m = OPTION_RE.match(s)
            if m:
                options.append({'key': m.group(1).upper(), 'text': _clean(m.group(2))})
            elif options:
                options[-1]['text'] = (options[-1]['text'] + ' ' + s).strip()

    mnum = NUMBER_RE.match(stem)
    if mnum:
        stem = mnum.group(2).strip()
    stem = re.sub(r'[（(]\s*[）)]\s*$', '', stem).strip()
    stem = re.sub(r'\s+', ' ', stem)

    if len(stem) < 3:
        return None

    # Deduplicate/keep option order.
    seen = set()
    opts = []
    for o in options:
        if o['key'] not in seen and o['text']:
            seen.add(o['key'])
            opts.append(o)
    opts.sort(key=lambda x: x['key'])

    return {
        'stem': stem,
        'options': opts,
        'chapter': chapter,
        'explanation': '',
        'difficulty': '未知',
        'qtype': '',
        'source_no': '',
    }


def _normalize_answer(raw: str) -> tuple[str, str]:
    """Return (answer, explanation-from-answer-line)."""
    raw = _clean(raw)
    explanation = ''
    for sep in ('。解析：', '。解析:', '解析：', '解析:'):
        if sep in raw:
            ans, explanation = raw.split(sep, 1)
            raw = ans
            break
    ans = raw.split('。', 1)[0].strip()
    if '。' in raw and not explanation:
        explanation = raw.split('。', 1)[1].strip()
    ans = ans.strip()
    if ans in ('正确', '对', '√', 'T', 'true', 'TRUE'):
        return '对', explanation
    if ans in ('错误', '错', '×', 'F', 'false', 'FALSE'):
        return '错', explanation
    ans = re.sub(r'[，,、\s]', '', ans).upper()
    if ans and all(c in 'ABCDE' for c in ans):
        ans = ''.join(sorted(set(ans)))
    return ans, explanation


def _infer_type(answer: str, options: list[dict[str, str]], explicit: str = '') -> str:
    e = explicit.strip()
    if '判断' in e:
        return '判断题'
    if '多选' in e:
        return '多选题'
    if '单选' in e:
        return '单选题'
    if answer in ('对', '错'):
        return '判断题'
    if len(answer) > 1:
        return '多选题'
    return '单选题'


def parse_lines(lines: list[str], fallback_chapter: str = '未分章') -> tuple[list[dict[str, Any]], list[str]]:
    records: list[dict[str, Any]] = []
    warnings: list[str] = []
    buf: list[str] = []
    state = 'before'
    last: dict[str, Any] | None = None
    current_chapter = fallback_chapter

    for idx, raw in enumerate(lines):
        s = _clean(raw)
        if not s:
            continue
        mch = CHAPTER_RE.match(s)
        if mch:
            current_chapter = s.split('：', 1)[0].strip()
            # A chapter header is not a question.
            if state == 'after':
                continue
            continue

        am = ANSWER_RE.match(s)
        if am:
            q = _parse_block(buf, current_chapter)
            if q:
                ans, expl = _normalize_answer(am.group(1))
                q['answer'] = ans
                q['explanation'] = expl
                records.append(q)
                last = q
            buf = []
            state = 'after'
            continue

        if state == 'after':
            em = EXPLAIN_RE.match(s)
            if em:
                if last is not None:
                    last['explanation'] = (last['explanation'] + ' ' + em.group(1)).strip()
                continue
            dm = DIFF_RE.match(s)
            if dm:
                if last is not None:
                    last['difficulty'] = _clean(dm.group(1)) or '未知'
                continue
            tm = TYPE_RE.match(s)
            if tm:
                if last is not None:
                    last['qtype'] = _clean(tm.group(1))
                continue
            if _is_boilerplate(s) or SECTION_RE.match(s):
                continue
            nxt = _clean(lines[idx + 1]) if idx + 1 < len(lines) else ''
            if _looks_like_question_start(s, nxt):
                state = 'before'
                buf = [s]
            else:
                # Explanation continuation.
                if last is not None and last.get('explanation'):
                    last['explanation'] = (last['explanation'] + ' ' + s).strip()
            continue

        # before answer
        if _is_boilerplate(s):
            continue
        if SECTION_RE.match(s):
            continue
        buf.append(s)

    # Set type and validate
    clean_records = []
    seen = set()
    for q in records:
        explicit = q.get('qtype', '')
        ans = q.get('answer', '')
        opts = q.get('options', [])
        qtype = _infer_type(ans, opts, explicit)
        if qtype == '判断题':
            if ans not in ('对', '错'):
                warnings.append(f'跳过一道判断题：答案不是对/错（{ans}）')
                continue
            q['options'] = []
        else:
            if len(opts) < 2:
                warnings.append('跳过一道选择题：选项少于 2 个')
                continue
            if not ans or any(c not in 'ABCDE' for c in ans):
                warnings.append('跳过一道选择题：答案不是 A-E')
                continue
            # Keep only answer letters that exist.
            valid = {o['key'] for o in opts}
            ans = ''.join(c for c in ans if c in valid)
            if not ans:
                warnings.append('跳过一道选择题：答案与选项不匹配')
                continue
            q['answer'] = ans
        q['qtype'] = qtype
        sig = q['stem'] + '|' + '|'.join(f"{o['key']}:{o['text']}" for o in opts) + '|' + q['answer']
        h = hashlib.sha1(sig.encode('utf-8')).hexdigest()
        if h in seen:
            continue
        seen.add(h)
        q['hash'] = h
        clean_records.append(q)
    return clean_records, warnings


def _map_section(section: str) -> str:
    s = str(section or '')
    if '判断' in s:
        return '判断题'
    if '单项' in s or '单选' in s:
        return '单选题'
    if '多项' in s or '多选' in s:
        return '多选题'
    if '案例' in s:
        return '案例分析题'
    if '综合' in s:
        return '综合题'
    if '填空' in s:
        return '填空题'
    if '简答' in s:
        return '简答题'
    return '简答题'


def _json_records(data: bytes) -> tuple[list[dict[str, Any]], list[str]]:
    """Import a structured question list.

    Accepted shape: a JSON list of objects with chapter/section/seq/stem/
    options/answer/analysis/case. This is the shape produced by the CPA
    question-bank build pipeline.
    """
    for enc in ('utf-8-sig', 'utf-8', 'gb18030'):
        try:
            raw = data.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError('JSON 编码无法识别，请用 UTF-8 保存。')
    payload = json.loads(raw)
    if isinstance(payload, dict):
        items = payload.get('questions') or payload.get('items') or []
    elif isinstance(payload, list):
        items = payload
    else:
        raise ValueError('JSON 顶层必须是题目列表。')
    if not isinstance(items, list) or not items:
        raise ValueError('JSON 里没有题目。')

    records: list[dict[str, Any]] = []
    warnings: list[str] = []
    seen = set()
    for idx, item in enumerate(items, 1):
        if not isinstance(item, dict):
            continue
        stem = str(item.get('stem') or '').strip()
        case = str(item.get('case') or '').strip()
        if case:
            stem = f'【案例材料】{case}\n\n【问题】{stem}'
        if not stem:
            continue
        qtype = _map_section(item.get('section') or item.get('qtype') or '')
        options = []
        for oi, opt in enumerate(item.get('options') or []):
            opt = str(opt).strip()
            m = OPTION_RE.match(opt)
            if m:
                options.append({'key': m.group(1).upper(), 'text': _clean(m.group(2))})
            elif opt:
                options.append({'key': chr(65 + oi), 'text': opt})
        options = [o for o in options if o['text']]
        options.sort(key=lambda x: x['key'])

        answer = str(item.get('answer') or '').strip()
        if qtype == '判断题':
            answer = '对' if answer in ('正确', '对', '√', 'T', 'true', 'TRUE') else '错'
        elif qtype in ('单选题', '多选题'):
            answer = re.sub(r'[，,、\s]', '', answer).upper()
            answer = ''.join(sorted(set(c for c in answer if c in 'ABCDE')))
        elif not answer:
            answer = '（题库未提供参考答案）'

        chapter = item.get('chapter')
        chapter_text = f'第{chapter}章' if chapter not in (None, '') else '未分章'
        source_no = str(item.get('seq') or idx)
        explanation = str(item.get('analysis') or '').strip()
        q = {
            'stem': stem,
            'options': options,
            'chapter': chapter_text,
            'qtype': qtype,
            'answer': answer,
            'explanation': explanation,
            'difficulty': '未知',
            'source_no': source_no,
        }
        sig = stem + '|' + '|'.join(f"{o['key']}:{o['text']}" for o in options) + '|' + answer
        h = hashlib.sha1(sig.encode('utf-8')).hexdigest()
        if h in seen:
            continue
        seen.add(h)
        q['hash'] = h
        records.append(q)
    if not records:
        raise ValueError('JSON 里没有可用题目。')
    return records, warnings


def _pdf_lines(data: bytes) -> list[str]:
    """Extract text lines from a text-based PDF.

    Desktop uses PyMuPDF when available; Android (Chaquopy) has no PyMuPDF
    Android wheel, so it falls back to pure-Python pypdf.
    """
    lines: list[str] = []

    def add(text: str) -> None:
        for line in text.splitlines():
            s = _clean(line)
            if not s:
                continue
            if re.fullmatch(r'\d{1,4}', s):
                continue
            if re.fullmatch(r'第\s*\d+\s*页', s):
                continue
            lines.append(s)

    try:
        import pymupdf
    except Exception:
        pymupdf = None

    if pymupdf is not None:
        doc = pymupdf.open(stream=data, filetype='pdf')
        try:
            for page in doc:
                add(page.get_text('text'))
        finally:
            doc.close()
    else:
        # Android: no PyMuPDF wheel. Try pdfminer.six first; it handles CJK
        # ToUnicode maps and common PDF generators better than pypdf.
        try:
            from pdfminer.high_level import extract_text
            text = extract_text(io.BytesIO(data))
            if text and text.strip():
                add(text)
                if lines:
                    return _drop_pdf_cover(lines)
        except Exception:
            pass
        try:
            from pypdf import PdfReader
        except Exception as exc:  # pragma: no cover - depends on host
            raise ValueError('缺少 PDF 解析组件，请安装 pymupdf 或 pypdf，或上传 .docx。') from exc
        reader = PdfReader(io.BytesIO(data))
        for page in reader.pages:
            add(page.extract_text() or '')
    return _drop_pdf_cover(lines)


def _drop_pdf_cover(lines: list[str]) -> list[str]:
    """Drop cover / table-of-contents material before the first chapter."""
    for i, s in enumerate(lines):
        if CHAPTER_RE.match(s):
            return lines[i:]
    return lines


def parse_upload(data: bytes, filename: str) -> tuple[list[dict[str, Any]], list[str], str]:
    name = Path(filename).name
    ext = Path(name).suffix.lower()
    if ext == '.json':
        records, warnings = _json_records(data)
        return records, warnings, Path(name).stem
    if ext == '.pdf':
        lines = _pdf_lines(data)
    elif ext == '.docx':
        lines = _docx_lines(data)
    elif ext == '.doc':
        lines = _doc_lines(data)
    elif ext in ('.txt', '.md', '.csv'):
        for enc in ('utf-8-sig', 'utf-8', 'gb18030'):
            try:
                text = data.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise ValueError('文本编码无法识别，请用 UTF-8 保存。')
        lines = text.splitlines()
    else:
        raise ValueError('只支持 .docx、.doc、.pdf、.json、.txt、.md 格式。')

    fallback = Path(name).stem
    m = re.search(r'第\s*([0-9一二三四五六七八九十]+)\s*章', fallback)
    chapter = f'第{m.group(1)}章' if m else '未分章'
    records, warnings = parse_lines(lines, chapter)
    if not records:
        raise ValueError('没有解析到题目。请确认题库包含“答案：/【答案】”标记和选项。')
    return records, warnings, fallback
