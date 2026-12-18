# -*- coding: utf-8 -*-
from __future__ import annotations

import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

import httpx
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from parser import parse_upload

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.getenv('TIHAI_DATA_DIR', str(BASE_DIR / 'data')))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = Path(os.getenv('QUIZ_DB_PATH', str(DATA_DIR / 'quiz.db')))
STATIC_DIR = Path(os.getenv('TIHAI_STATIC_DIR', str(BASE_DIR / 'static')))

app = FastAPI(title='题海 · 吾将上下而求索', version='1.5.0')

SUBJECTIVE_TYPES = ('填空题', '简答题', '综合题', '案例分析题')
DEEPSEEK_BASE_URL = os.getenv('DEEPSEEK_BASE_URL', 'https://api.deepseek.com').rstrip('/')
DEEPSEEK_MODEL = os.getenv('DEEPSEEK_MODEL', 'deepseek-chat')
AI_SYSTEM_PROMPT = '''你是一位耐心、专业的注册会计师《经济法》辅导老师。
你的任务是回答学生主动提出的具体疑问，不是复述整道题或做泛泛的总结。

请遵守：
1. 先直接回答学生的问题；问题不清楚时先确认，再回答。
2. 多用例子、对比、记忆方法和通俗解释；需要时联系题干中的具体词句或选项。
3. 优先依据当前题目的标准答案和题库解析（如果提供了）；可以补充一般法律知识，但不要编造法条、条文号或案例。不确定时明确说明。
4. 如果题库答案或解析可能有误，可以指出并解释理由，但仍要尊重题目语境。
5. 回答简洁、有教学感，必要时分点；结尾可以给一个易错点提醒或一个引导性的小问题。
6. 用中文回答。'''


def now() -> str:
    return datetime.now().strftime('%Y-%m-%d %H:%M:%S')


def learning_day(at: datetime | None = None) -> str:
    moment = at or datetime.now()
    return (moment - timedelta(hours=4)).date().isoformat()


def get_setting(conn: sqlite3.Connection, key: str, default: str) -> str:
    row = conn.execute('SELECT value FROM settings WHERE key = ?', (key,)).fetchone()
    return row['value'] if row else default


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        '''INSERT INTO settings(key, value) VALUES(?,?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value''',
        (key, value),
    )


def daily_goal(conn: sqlite3.Connection) -> int:
    try:
        return max(1, min(100, int(get_setting(conn, 'daily_goal', '20'))))
    except Exception:
        return 20


def daily_question_count(conn: sqlite3.Connection, day: str) -> int:
    return conn.execute(
        '''SELECT COUNT(DISTINCT question_id) FROM attempts
           WHERE date(created_at, '-4 hours') = ?''',
        (day,),
    ).fetchone()[0]


def maybe_checkin(conn: sqlite3.Connection, day: str | None = None) -> bool:
    day = day or learning_day()
    goal = daily_goal(conn)
    count = daily_question_count(conn, day)
    if count < goal:
        return False
    if conn.execute('SELECT 1 FROM checkins WHERE day = ?', (day,)).fetchone():
        return False
    conn.execute(
        'INSERT INTO checkins(day, goal, question_count, created_at) VALUES(?,?,?,?)',
        (day, goal, count, now()),
    )
    return True


def checkin_summary(conn: sqlite3.Connection) -> dict[str, Any]:
    today = learning_day()
    goal = daily_goal(conn)
    today_count = daily_question_count(conn, today)
    checked_today = conn.execute('SELECT 1 FROM checkins WHERE day = ?', (today,)).fetchone() is not None
    if not checked_today and today_count >= goal:
        maybe_checkin(conn, today)
        checked_today = True

    rows = conn.execute('SELECT day FROM checkins ORDER BY day').fetchall()
    checkin_dates = [r['day'] for r in rows]
    date_set = set(checkin_dates)

    longest = 0
    run = 0
    previous = None
    for raw in checkin_dates:
        current = date.fromisoformat(raw)
        if previous and current == previous + timedelta(days=1):
            run += 1
        else:
            run = 1
        longest = max(longest, run)
        previous = current

    today_date = date.fromisoformat(today)
    cursor = today_date if today in date_set else today_date - timedelta(days=1)
    current_streak = 0
    while cursor.isoformat() in date_set:
        current_streak += 1
        cursor -= timedelta(days=1)

    start = today_date - timedelta(days=today_date.weekday() + 28)
    counts = {
        r['day']: r['count']
        for r in conn.execute(
            '''SELECT date(created_at, '-4 hours') AS day, COUNT(DISTINCT question_id) AS count
               FROM attempts
               WHERE date(created_at, '-4 hours') >= ?
               GROUP BY day''',
            (start.isoformat(),),
        ).fetchall()
    }
    calendar = []
    for offset in range(35):
        d = (start + timedelta(days=offset)).isoformat()
        future = (start + timedelta(days=offset)) > today_date
        count = 0 if future else int(counts.get(d, 0))
        checked = (not future) and d in date_set
        level = 0
        if count > 0:
            level = 1 if count < goal else (2 if count < goal * 2 else 3)
        calendar.append({
            'date': d,
            'questions': count,
            'checked': checked,
            'level': level,
            'future': future,
        })

    yesterday = (today_date - timedelta(days=1)).isoformat()
    makeup_month = today[:7]
    makeup_used = conn.execute(
        'SELECT 1 FROM checkin_makeups WHERE month = ?', (makeup_month,)
    ).fetchone() is not None
    yesterday_checked = yesterday in date_set
    makeup = {
        'month': makeup_month,
        'day': yesterday,
        'used': makeup_used,
        'yesterday_checked': yesterday_checked,
        'available': (not makeup_used) and (not yesterday_checked),
    }

    return {
        'goal': goal,
        'today': {
            'date': today,
            'questions': today_count,
            'goal': goal,
            'checked_in': checked_today,
            'remaining': max(0, goal - today_count),
            'progress': min(100, round(today_count / goal * 100)) if goal else 0,
        },
        'current_streak': current_streak,
        'longest_streak': longest,
        'calendar': calendar,
        'badges': [
            {'days': days, 'reached': longest >= days}
            for days in (7, 30, 100)
        ],
        'makeup': makeup,
    }


@contextmanager
def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA foreign_keys = ON')
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with db() as conn:
        conn.executescript('''
        CREATE TABLE IF NOT EXISTS banks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            filename TEXT,
            created_at TEXT NOT NULL,
            question_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS questions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bank_id INTEGER NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
            chapter TEXT NOT NULL DEFAULT '未分章',
            qtype TEXT NOT NULL DEFAULT '单选题',
            stem TEXT NOT NULL,
            options_json TEXT NOT NULL DEFAULT '[]',
            answer TEXT NOT NULL,
            explanation TEXT NOT NULL DEFAULT '',
            difficulty TEXT NOT NULL DEFAULT '未知',
            source_no TEXT NOT NULL DEFAULT '',
            qhash TEXT NOT NULL,
            UNIQUE(bank_id, qhash)
        );
        CREATE TABLE IF NOT EXISTS wrong (
            question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
            wrong_count INTEGER NOT NULL DEFAULT 0,
            correct_streak INTEGER NOT NULL DEFAULT 0,
            mastered INTEGER NOT NULL DEFAULT 0,
            last_wrong TEXT,
            last_answer TEXT
        );
        CREATE TABLE IF NOT EXISTS attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
            session_id TEXT,
            chosen TEXT NOT NULL,
            correct INTEGER NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            mode TEXT NOT NULL,
            bank_id INTEGER,
            chapter TEXT,
            qtype TEXT,
            total INTEGER NOT NULL DEFAULT 0,
            correct INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS notes (
            note_key TEXT PRIMARY KEY,
            content TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS favorites (
            note_key TEXT PRIMARY KEY,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS checkins (
            day TEXT PRIMARY KEY,
            goal INTEGER NOT NULL,
            question_count INTEGER NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS checkin_makeups (
            month TEXT PRIMARY KEY,
            day TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS exam_history (
            session_id TEXT PRIMARY KEY,
            mode TEXT NOT NULL DEFAULT 'exam',
            created_at TEXT NOT NULL,
            submitted_at TEXT NOT NULL,
            finished_at TEXT,
            bank_id INTEGER,
            bank_name TEXT,
            chapter TEXT,
            total INTEGER NOT NULL DEFAULT 0,
            objective_correct INTEGER NOT NULL DEFAULT 0,
            subjective_count INTEGER NOT NULL DEFAULT 0,
            final_correct INTEGER NOT NULL DEFAULT 0,
            details_json TEXT NOT NULL DEFAULT '[]'
        );
        -- Sync-ready scaffolding for the future phone <-> PC sync phase.
        -- Phase 1 stays local-only; these tables reserve stable device identity
        -- and local<->remote id mappings so a later sync layer does not need
        -- to rewrite the existing data tables.
        CREATE TABLE IF NOT EXISTS sync_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_links (
            entity TEXT NOT NULL,
            local_id TEXT NOT NULL,
            remote_id TEXT,
            remote_version TEXT,
            updated_at TEXT NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(entity, local_id)
        );
        CREATE INDEX IF NOT EXISTS idx_questions_bank ON questions(bank_id);
        CREATE INDEX IF NOT EXISTS idx_attempts_question ON attempts(question_id);
        CREATE INDEX IF NOT EXISTS idx_wrong_mastered ON wrong(mastered);
        CREATE INDEX IF NOT EXISTS idx_sync_links_remote ON sync_links(entity, remote_id);
        ''')
        meta = {r['key']: r['value'] for r in conn.execute('SELECT key, value FROM sync_meta').fetchall()}
        if not meta.get('device_id'):
            conn.execute(
                'INSERT INTO sync_meta(key, value) VALUES(?, ?)',
                ('device_id', str(uuid.uuid4())),
            )
        conn.execute("INSERT OR IGNORE INTO sync_meta(key, value) VALUES('schema_version', '1')")
        conn.execute("INSERT OR IGNORE INTO sync_meta(key, value) VALUES('sync_mode', 'local')")


init_db()


def rows_to_list(rows) -> list[dict[str, Any]]:
    return [dict(r) for r in rows]


def parse_options(raw: str | None) -> list[dict[str, str]]:
    try:
        value = json.loads(raw or '[]')
        return value if isinstance(value, list) else []
    except Exception:
        return []


def question_public(row: sqlite3.Row) -> dict[str, Any]:
    note = row['note'] if 'note' in row.keys() else ''
    return {
        'id': row['id'],
        'bank_id': row['bank_id'],
        'bank_name': row['bank_name'] if 'bank_name' in row.keys() else '',
        'chapter': row['chapter'],
        'qtype': row['qtype'],
        'qhash': row['qhash'],
        'stem': row['stem'],
        'options': parse_options(row['options_json']),
        'difficulty': row['difficulty'],
        'note': note or '',
        'has_note': bool((note or '').strip()),
        'is_favorite': bool(row['is_favorite']) if 'is_favorite' in row.keys() else False,
    }


def question_full(row: sqlite3.Row) -> dict[str, Any]:
    data = question_public(row)
    data['answer'] = row['answer']
    data['explanation'] = row['explanation']
    return data


def normalize_choice(value: str) -> str:
    value = (value or '').strip()
    if value in ('__self_ok__', '__self_no__'):
        return value
    if value in ('正确', '对', '√'):
        return '对'
    if value in ('错误', '错', '×'):
        return '错'
    value = value.upper()
    return ''.join(sorted(set(c for c in value if c in 'ABCDE')))


def is_correct(qtype: str, answer: str, chosen: str) -> bool:
    if qtype in SUBJECTIVE_TYPES:
        return chosen == '__self_ok__'
    if qtype == '判断题':
        return chosen == answer
    if qtype == '多选题':
        return set(chosen) == set(answer)
    return chosen == answer


class QuizRequest(BaseModel):
    bank_id: int | None = None
    chapter: str | None = None
    qtype: str | None = None
    qtypes: list[str] | None = None
    count: int = Field(default=10, ge=1, le=100)
    mode: str = 'random'
    question_ids: list[int] | None = None


class AnswerRequest(BaseModel):
    question_id: int
    chosen: str
    session_id: str | None = None


class MasterRequest(BaseModel):
    mastered: bool = True


class NoteRequest(BaseModel):
    content: str = Field(default='', max_length=20000)


class AIChatMessage(BaseModel):
    role: Literal['user', 'assistant']
    content: str = Field(min_length=1, max_length=8000)


class AIChatRequest(BaseModel):
    question_id: int
    messages: list[AIChatMessage] = Field(default_factory=list)
    user_choice: str | None = Field(default=None, max_length=100)
    user_correct: bool | None = None
    answered: bool = True


class FavoriteRequest(BaseModel):
    favorite: bool = True


class ExamAnswer(BaseModel):
    question_id: int
    chosen: str = ''


class ExamSubmitRequest(BaseModel):
    session_id: str | None = None
    answers: list[ExamAnswer] = Field(default_factory=list)


class ImportRequest(BaseModel):
    format: str | None = None
    version: int = 1
    data: dict[str, Any]


class CheckinGoalRequest(BaseModel):
    goal: int = Field(ge=1, le=100)


def bank_name_exists(conn: sqlite3.Connection, name: str) -> bool:
    return conn.execute('SELECT 1 FROM banks WHERE name = ?', (name,)).fetchone() is not None


def unique_bank_name(conn: sqlite3.Connection, name: str) -> str:
    if not bank_name_exists(conn, name):
        return name
    i = 2
    while bank_name_exists(conn, f'{name} ({i})'):
        i += 1
    return f'{name} ({i})'


def insert_bank(conn: sqlite3.Connection, name: str, filename: str,
                questions: list[dict[str, Any]]) -> tuple[int, int, list[str]]:
    name = unique_bank_name(conn, name)
    cur = conn.execute(
        'INSERT INTO banks(name, filename, created_at, question_count) VALUES(?,?,?,?)',
        (name, filename, now(), 0),
    )
    bank_id = cur.lastrowid
    inserted = 0
    warnings: list[str] = []
    for q in questions:
        try:
            conn.execute(
                '''INSERT INTO questions
                   (bank_id, chapter, qtype, stem, options_json, answer,
                    explanation, difficulty, source_no, qhash)
                   VALUES(?,?,?,?,?,?,?,?,?,?)''',
                (
                    bank_id,
                    q.get('chapter') or '未分章',
                    q.get('qtype') or '单选题',
                    q['stem'],
                    json.dumps(q.get('options') or [], ensure_ascii=False),
                    q['answer'],
                    q.get('explanation') or '',
                    q.get('difficulty') or '未知',
                    q.get('source_no') or '',
                    q['hash'],
                ),
            )
            inserted += 1
        except sqlite3.IntegrityError:
            warnings.append('跳过一道重复题')
    conn.execute('UPDATE banks SET question_count = ? WHERE id = ?', (inserted, bank_id))
    return bank_id, inserted, warnings


@app.get('/api/health')
def health():
    return {'ok': True, 'time': now()}


@app.get('/api/sync/status')
def sync_status():
    """Read-only sync-readiness report for the future phone <-> PC phase."""
    with db() as conn:
        meta = {r['key']: r['value'] for r in conn.execute('SELECT key, value FROM sync_meta').fetchall()}
        counts = {}
        for table in ('banks', 'questions', 'attempts', 'wrong', 'notes', 'favorites', 'checkins', 'exam_history', 'sessions'):
            counts[table] = conn.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0]
        links = conn.execute('SELECT COUNT(*) FROM sync_links').fetchone()[0]
    return {
        'mode': meta.get('sync_mode', 'local'),
        'protocol_version': 1,
        'device_id': meta.get('device_id', ''),
        'schema_version': meta.get('schema_version', '1'),
        'last_sync_at': meta.get('last_sync_at', ''),
        'counts': counts,
        'sync_links': links,
        'note': 'Phase 1 is local-only. Sync tables reserve device identity and id mappings for Phase 2.',
    }


@app.get('/api/banks')
def list_banks():
    with db() as conn:
        rows = conn.execute('''
            SELECT b.*,
                   COALESCE(a.attempts, 0) AS attempts,
                   COALESCE(a.correct, 0) AS correct,
                   COALESCE(s.subjective, 0) AS subjective
            FROM banks b
            LEFT JOIN (
                SELECT q.bank_id,
                       COUNT(*) AS attempts,
                       SUM(CASE WHEN at.correct = 1 THEN 1 ELSE 0 END) AS correct
                FROM attempts at JOIN questions q ON q.id = at.question_id
                GROUP BY q.bank_id
            ) a ON a.bank_id = b.id
            LEFT JOIN (
                SELECT bank_id,
                       SUM(CASE WHEN qtype IN ('填空题','简答题','综合题','案例分析题')
                                THEN 1 ELSE 0 END) AS subjective
                FROM questions GROUP BY bank_id
            ) s ON s.bank_id = b.id
            ORDER BY b.question_count DESC, b.id DESC
        ''').fetchall()
        banks = []
        for r in rows:
            item = dict(r)
            item['accuracy'] = round((item['correct'] / item['attempts']) * 100, 1) if item['attempts'] else 0
            banks.append(item)
        return {'banks': banks}


@app.delete('/api/banks/{bank_id}')
def delete_bank(bank_id: int):
    with db() as conn:
        if not conn.execute('SELECT id FROM banks WHERE id = ?', (bank_id,)).fetchone():
            raise HTTPException(404, '题库不存在')
        conn.execute('DELETE FROM banks WHERE id = ?', (bank_id,))
    return {'ok': True}


@app.post('/api/upload')
async def upload(files: list[UploadFile] = File(...)):
    results = []
    for file in files:
        filename = file.filename or '未命名题库'
        data = await file.read()
        if not data:
            results.append({'filename': filename, 'ok': False, 'error': '文件为空'})
            continue
        if len(data) > 25 * 1024 * 1024:
            results.append({'filename': filename, 'ok': False, 'error': '文件超过 25MB'})
            continue
        try:
            questions, warnings, stem = await run_in_threadpool(parse_upload, data, filename)
            with db() as conn:
                bank_id, inserted, db_warnings = insert_bank(conn, stem, filename, questions)
            results.append({
                'filename': filename,
                'ok': True,
                'bank_id': bank_id,
                'name': stem,
                'count': inserted,
                'warnings': warnings[:10] + db_warnings[:10],
            })
        except Exception as exc:
            results.append({'filename': filename, 'ok': False, 'error': str(exc)})
    if not any(r.get('ok') for r in results):
        raise HTTPException(400, results[0].get('error') if results else '上传失败')
    return {'results': results}


@app.get('/api/banks/{bank_id}/meta')
def bank_meta(bank_id: int):
    with db() as conn:
        bank = conn.execute('SELECT * FROM banks WHERE id = ?', (bank_id,)).fetchone()
        if not bank:
            raise HTTPException(404, '题库不存在')
        chapters = rows_to_list(conn.execute(
            '''SELECT chapter, COUNT(*) AS count FROM questions
               WHERE bank_id = ? GROUP BY chapter ORDER BY chapter''', (bank_id,)
        ).fetchall())
        types = rows_to_list(conn.execute(
            '''SELECT qtype, COUNT(*) AS count FROM questions
               WHERE bank_id = ? GROUP BY qtype ORDER BY qtype''', (bank_id,)
        ).fetchall())
        return {'bank': dict(bank), 'chapters': chapters, 'types': types}


def balanced_mock(pool: list[sqlite3.Row], count: int) -> list[sqlite3.Row]:
    groups: dict[tuple[str, str], list[sqlite3.Row]] = {}
    for r in pool:
        groups.setdefault((r['chapter'], r['qtype']), []).append(r)
    for items in groups.values():
        items.sort(key=lambda r: r['id'])
    selected = []
    keys = list(groups.keys())
    while len(selected) < count and keys:
        for key in list(keys):
            if groups[key]:
                selected.append(groups[key].pop(0))
                if len(selected) >= count:
                    break
            else:
                keys.remove(key)
    return selected


@app.post('/api/quiz')
def create_quiz(req: QuizRequest):
    if req.mode not in ('random', 'wrong', 'weak', 'mock', 'exam'):
        raise HTTPException(400, '未知的练习模式')

    where = []
    params: list[Any] = []
    joins = 'JOIN banks b ON b.id = q.bank_id'
    note_join = 'LEFT JOIN notes n ON n.note_key = q.qhash'
    note_select = "COALESCE(n.content, '') AS note"
    favorite_select = 'EXISTS(SELECT 1 FROM favorites f WHERE f.note_key = q.qhash) AS is_favorite'
    if req.bank_id:
        where.append('q.bank_id = ?')
        params.append(req.bank_id)
    if req.chapter:
        where.append('q.chapter = ?')
        params.append(req.chapter)
    if req.qtypes:
        clean_types = [t for t in req.qtypes if t]
        if clean_types:
            placeholders = ','.join('?' for _ in clean_types)
            where.append(f'q.qtype IN ({placeholders})')
            params.extend(clean_types)
    elif req.qtype:
        where.append('q.qtype = ?')
        params.append(req.qtype)

    with db() as conn:
        if req.question_ids:
            placeholders = ','.join('?' for _ in req.question_ids)
            rows = conn.execute(
                f'''SELECT q.*, b.name AS bank_name, {note_select}, {favorite_select}
                    FROM questions q {joins} {note_join}
                    WHERE q.id IN ({placeholders})''', req.question_ids
            ).fetchall()
            by_id = {r['id']: r for r in rows}
            rows = [by_id[i] for i in req.question_ids if i in by_id]
        elif req.mode == 'wrong':
            where.append('w.mastered = 0')
            sql = f'''SELECT q.*, b.name AS bank_name, {note_select}, {favorite_select}
                      FROM questions q
                      {joins} {note_join}
                      JOIN wrong w ON w.question_id = q.id
                      WHERE {' AND '.join(where)}
                      ORDER BY w.wrong_count DESC, RANDOM() LIMIT ?'''
            rows = conn.execute(sql, (*params, req.count)).fetchall()
            if not rows:
                raise HTTPException(400, '错题本是空的，先做一组练习吧')
        elif req.mode == 'weak':
            sql = f'''SELECT q.*, b.name AS bank_name, {note_select}, {favorite_select},
                      COALESCE(w.wrong_count, 0) AS wc
                      FROM questions q {joins} {note_join}
                      LEFT JOIN wrong w ON w.question_id = q.id
                      WHERE {' AND '.join(where) if where else '1=1'}
                      ORDER BY wc DESC, RANDOM() LIMIT ?'''
            rows = conn.execute(sql, (*params, req.count)).fetchall()
        elif req.mode in ('mock', 'exam'):
            sql = f'''SELECT q.*, b.name AS bank_name, {note_select}, {favorite_select}
                      FROM questions q {joins} {note_join}
                      WHERE {' AND '.join(where) if where else '1=1'}
                      ORDER BY RANDOM()'''
            rows = balanced_mock(conn.execute(sql, params).fetchall(), req.count)
        else:
            sql = f'''SELECT q.*, b.name AS bank_name, {note_select}, {favorite_select}
                      FROM questions q {joins} {note_join}
                      WHERE {' AND '.join(where) if where else '1=1'}
                      ORDER BY RANDOM() LIMIT ?'''
            rows = conn.execute(sql, (*params, req.count)).fetchall()

        if not rows:
            raise HTTPException(400, '没有符合条件的题目')
        session_id = uuid.uuid4().hex
        session_qtype = req.qtype or (','.join(req.qtypes) if req.qtypes else None)
        conn.execute(
            '''INSERT INTO sessions(id, mode, bank_id, chapter, qtype, total, created_at)
               VALUES(?,?,?,?,?,?,?)''',
            (session_id, req.mode, req.bank_id, req.chapter, session_qtype, len(rows), now()),
        )
        return {
            'session_id': session_id,
            'mode': req.mode,
            'total': len(rows),
            'questions': [question_public(r) for r in rows],
        }


@app.get('/api/questions/{question_id}/reference')
def question_reference(question_id: int):
    with db() as conn:
        q = conn.execute(
            'SELECT id, qtype, answer, explanation FROM questions WHERE id = ?',
            (question_id,),
        ).fetchone()
        if not q:
            raise HTTPException(404, '题目不存在')
        return {
            'id': q['id'],
            'qtype': q['qtype'],
            'answer': q['answer'],
            'explanation': q['explanation'],
        }


@app.get('/api/questions/{question_id}/note')
def get_note(question_id: int):
    with db() as conn:
        q = conn.execute('SELECT id, qhash FROM questions WHERE id = ?', (question_id,)).fetchone()
        if not q:
            raise HTTPException(404, '题目不存在')
        row = conn.execute(
            'SELECT content, updated_at FROM notes WHERE note_key = ?', (q['qhash'],)
        ).fetchone()
        return {
            'question_id': q['id'],
            'content': row['content'] if row else '',
            'updated_at': row['updated_at'] if row else None,
        }


@app.put('/api/questions/{question_id}/note')
def save_note(question_id: int, req: NoteRequest):
    content = (req.content or '').strip()
    with db() as conn:
        q = conn.execute('SELECT id, qhash FROM questions WHERE id = ?', (question_id,)).fetchone()
        if not q:
            raise HTTPException(404, '题目不存在')
        if content:
            conn.execute(
                '''INSERT INTO notes(note_key, content, updated_at) VALUES(?,?,?)
                   ON CONFLICT(note_key) DO UPDATE SET
                     content = excluded.content, updated_at = excluded.updated_at''',
                (q['qhash'], content, now()),
            )
        else:
            conn.execute('DELETE FROM notes WHERE note_key = ?', (q['qhash'],))
        return {
            'question_id': q['id'],
            'content': content,
            'updated_at': now() if content else None,
        }


@app.post('/api/questions/{question_id}/favorite')
def set_favorite(question_id: int, req: FavoriteRequest):
    with db() as conn:
        q = conn.execute('SELECT id, qhash FROM questions WHERE id = ?', (question_id,)).fetchone()
        if not q:
            raise HTTPException(404, '题目不存在')
        if req.favorite:
            conn.execute(
                'INSERT OR IGNORE INTO favorites(note_key, created_at) VALUES(?,?)',
                (q['qhash'], now()),
            )
        else:
            conn.execute('DELETE FROM favorites WHERE note_key = ?', (q['qhash'],))
    return {'question_id': question_id, 'is_favorite': req.favorite}


@app.get('/api/search')
def search_questions(
    q: str = '',
    bank_id: int | None = None,
    chapter: str | None = None,
    qtype: str | None = None,
    favorite_only: bool = False,
    limit: int = 100,
    offset: int = 0,
):
    keyword = (q or '').strip()
    if not keyword and not favorite_only:
        return {'questions': [], 'total': 0, 'keyword': keyword}

    where = []
    params: list[Any] = []
    if keyword:
        like = f'%{keyword}%'
        where.append(
            "(q.stem LIKE ? OR q.options_json LIKE ? OR q.explanation LIKE ? "
            "OR COALESCE(n.content, '') LIKE ?)"
        )
        params.extend([like, like, like, like])
    if bank_id:
        where.append('q.bank_id = ?')
        params.append(bank_id)
    if chapter:
        where.append('q.chapter = ?')
        params.append(chapter)
    if qtype:
        where.append('q.qtype = ?')
        params.append(qtype)
    if favorite_only:
        where.append('EXISTS(SELECT 1 FROM favorites f WHERE f.note_key = q.qhash)')
    where_sql = ' AND '.join(where) if where else '1=1'
    limit = max(1, min(int(limit), 200))
    offset = max(0, int(offset))

    with db() as conn:
        total = conn.execute(
            f'''SELECT COUNT(*)
                FROM questions q
                JOIN banks b ON b.id = q.bank_id
                LEFT JOIN notes n ON n.note_key = q.qhash
                WHERE {where_sql}''',
            params,
        ).fetchone()[0]
        rows = conn.execute(
            f'''SELECT q.*, b.name AS bank_name,
                       COALESCE(n.content, '') AS note,
                       EXISTS(SELECT 1 FROM favorites f WHERE f.note_key = q.qhash) AS is_favorite
                FROM questions q
                JOIN banks b ON b.id = q.bank_id
                LEFT JOIN notes n ON n.note_key = q.qhash
                WHERE {where_sql}
                ORDER BY q.bank_id, q.id
                LIMIT ? OFFSET ?''',
            (*params, limit, offset),
        ).fetchall()
    return {
        'questions': [question_full(r) for r in rows],
        'total': total,
        'keyword': keyword,
    }


@app.get('/api/export')
def export_data():
    with db() as conn:
        data = {
            'banks': rows_to_list(conn.execute('SELECT * FROM banks ORDER BY id').fetchall()),
            'questions': rows_to_list(conn.execute('SELECT * FROM questions ORDER BY id').fetchall()),
            'wrong': rows_to_list(conn.execute('SELECT * FROM wrong ORDER BY question_id').fetchall()),
            'attempts': rows_to_list(conn.execute('SELECT * FROM attempts ORDER BY id').fetchall()),
            'sessions': rows_to_list(conn.execute('SELECT * FROM sessions ORDER BY created_at').fetchall()),
            'notes': rows_to_list(conn.execute('SELECT * FROM notes ORDER BY updated_at').fetchall()),
            'favorites': rows_to_list(conn.execute('SELECT * FROM favorites ORDER BY created_at').fetchall()),
            'checkins': rows_to_list(conn.execute('SELECT * FROM checkins ORDER BY day').fetchall()),
            'checkin_makeups': rows_to_list(conn.execute('SELECT * FROM checkin_makeups ORDER BY month').fetchall()),
            'settings': rows_to_list(conn.execute('SELECT * FROM settings ORDER BY key').fetchall()),
            'exam_history': rows_to_list(conn.execute('SELECT * FROM exam_history ORDER BY submitted_at').fetchall()),
        }
    return {
        'format': 'cpa-quiz-backup',
        'version': 1,
        'exported_at': now(),
        'data': data,
    }


@app.post('/api/import')
def import_data(req: ImportRequest):
    if req.format and req.format != 'cpa-quiz-backup':
        raise HTTPException(400, '不是本工具导出的备份文件')
    data = req.data or {}
    banks = data.get('banks')
    questions = data.get('questions')
    if not isinstance(banks, list) or not isinstance(questions, list):
        raise HTTPException(400, '备份文件缺少题库或题目数据')

    def items(key: str) -> list[dict[str, Any]]:
        value = data.get(key)
        return value if isinstance(value, list) else []

    with db() as conn:
        conn.execute('DELETE FROM attempts')
        conn.execute('DELETE FROM wrong')
        conn.execute('DELETE FROM sessions')
        conn.execute('DELETE FROM notes')
        conn.execute('DELETE FROM favorites')
        conn.execute('DELETE FROM checkins')
        conn.execute('DELETE FROM checkin_makeups')
        conn.execute('DELETE FROM settings')
        conn.execute('DELETE FROM exam_history')
        conn.execute('DELETE FROM questions')
        conn.execute('DELETE FROM banks')
        # Importing a backup replaces local data: stale sync mappings must go,
        # while the device identity in sync_meta is preserved.
        conn.execute('DELETE FROM sync_links')
        conn.execute("DELETE FROM sync_meta WHERE key = 'last_sync_at'")
        for b in banks:
            conn.execute(
                '''INSERT INTO banks(id, name, filename, created_at, question_count)
                   VALUES(?,?,?,?,?)''',
                (b.get('id'), b.get('name') or '导入题库', b.get('filename') or '',
                 b.get('created_at') or now(), b.get('question_count') or 0),
            )
        for q in questions:
            conn.execute(
                '''INSERT INTO questions(id, bank_id, chapter, qtype, stem, options_json,
                       answer, explanation, difficulty, source_no, qhash)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?)''',
                (q.get('id'), q.get('bank_id'), q.get('chapter') or '未分章',
                 q.get('qtype') or '单选题', q.get('stem') or '',
                 q.get('options_json') or '[]', q.get('answer') or '',
                 q.get('explanation') or '', q.get('difficulty') or '未知',
                 q.get('source_no') or '', q.get('qhash') or ''),
            )
        for w in items('wrong'):
            conn.execute(
                '''INSERT INTO wrong(question_id, wrong_count, correct_streak,
                       mastered, last_wrong, last_answer) VALUES(?,?,?,?,?,?)''',
                (w.get('question_id'), w.get('wrong_count') or 0,
                 w.get('correct_streak') or 0, w.get('mastered') or 0,
                 w.get('last_wrong'), w.get('last_answer')),
            )
        for a in items('attempts'):
            conn.execute(
                '''INSERT INTO attempts(id, question_id, session_id, chosen,
                       correct, created_at) VALUES(?,?,?,?,?,?)''',
                (a.get('id'), a.get('question_id'), a.get('session_id'),
                 a.get('chosen') or '', a.get('correct') or 0,
                 a.get('created_at') or now()),
            )
        for s in items('sessions'):
            conn.execute(
                '''INSERT INTO sessions(id, mode, bank_id, chapter, qtype, total,
                       correct, created_at) VALUES(?,?,?,?,?,?,?,?)''',
                (s.get('id'), s.get('mode') or 'random', s.get('bank_id'),
                 s.get('chapter'), s.get('qtype'), s.get('total') or 0,
                 s.get('correct') or 0, s.get('created_at') or now()),
            )
        for n in items('notes'):
            conn.execute(
                'INSERT INTO notes(note_key, content, updated_at) VALUES(?,?,?)',
                (n.get('note_key'), n.get('content') or '', n.get('updated_at') or now()),
            )
        for f in items('favorites'):
            conn.execute(
                'INSERT INTO favorites(note_key, created_at) VALUES(?,?)',
                (f.get('note_key'), f.get('created_at') or now()),
            )
        for c in items('checkins'):
            conn.execute(
                '''INSERT INTO checkins(day, goal, question_count, created_at)
                   VALUES(?,?,?,?)''',
                (c.get('day'), c.get('goal') or 20, c.get('question_count') or 0,
                 c.get('created_at') or now()),
            )
        for m in items('checkin_makeups'):
            conn.execute(
                'INSERT INTO checkin_makeups(month, day, created_at) VALUES(?,?,?)',
                (m.get('month'), m.get('day'), m.get('created_at') or now()),
            )
        for s in items('settings'):
            conn.execute(
                'INSERT INTO settings(key, value) VALUES(?,?)',
                (s.get('key'), str(s.get('value') if s.get('value') is not None else '')),
            )
        for h in items('exam_history'):
            conn.execute(
                '''INSERT INTO exam_history
                   (session_id, mode, created_at, submitted_at, finished_at,
                    bank_id, bank_name, chapter, total, objective_correct,
                    subjective_count, final_correct, details_json)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                (
                    h.get('session_id'), h.get('mode') or 'exam',
                    h.get('created_at') or now(), h.get('submitted_at') or now(),
                    h.get('finished_at'), h.get('bank_id'), h.get('bank_name') or '',
                    h.get('chapter') or '', h.get('total') or 0,
                    h.get('objective_correct') or 0, h.get('subjective_count') or 0,
                    h.get('final_correct') or 0, h.get('details_json') or '[]',
                ),
            )
    return {
        'ok': True,
        'banks': len(banks),
        'questions': len(questions),
        'notes': len(items('notes')),
        'favorites': len(items('favorites')),
    }


def deepseek_headers(api_key: str) -> dict[str, str]:
    return {
        'Authorization': f'Bearer {api_key}',
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream',
    }


def deepseek_error_message(status: int, body: bytes | str = '') -> str:
    messages = {
        400: 'DeepSeek 请求参数有误，请稍后再试。',
        401: 'DeepSeek API Key 无效，请在 AI 设置里检查 Key。',
        402: 'DeepSeek 账户余额不足，请充值后再试。',
        429: 'DeepSeek 请求太频繁，请稍后再试。',
        500: 'DeepSeek 服务暂时不可用，请稍后再试。',
        503: 'DeepSeek 服务暂时不可用，请稍后再试。',
    }
    if status in messages:
        return messages[status]
    text = body.decode('utf-8', errors='ignore') if isinstance(body, bytes) else str(body or '')
    try:
        detail = json.loads(text).get('error', {}).get('message', '')
        if detail:
            return f'DeepSeek 请求失败：{detail[:160]}'
    except Exception:
        pass
    return f'DeepSeek 请求失败（HTTP {status}）'


def ai_question_context(q: sqlite3.Row, user_choice: str | None,
                        user_correct: bool | None, include_answer: bool = True) -> str:
    lines = [
        '【当前题目】',
        f"题型：{q['qtype']}；章节：{q['chapter']}",
        f"题干：{q['stem']}",
    ]
    options = parse_options(q['options_json'])
    if options:
        lines.append('选项：')
        lines.extend(f"  {o.get('key')}. {o.get('text')}" for o in options)
    if include_answer:
        lines.append(f"标准答案：{q['answer']}")
        if q['explanation']:
            lines.append(f"题库解析：{q['explanation']}")

    if user_choice:
        if user_choice == '__self_ok__':
            lines.append('学生自评：答对。')
        elif user_choice == '__self_no__':
            lines.append('学生自评：没答对。')
        elif not include_answer:
            lines.append(f'学生目前倾向：{user_choice}（尚未提交）')
        else:
            lines.append(f'学生选择：{user_choice}')
    if include_answer and user_correct is True:
        lines.append('学生回答：正确。')
    elif include_answer and user_correct is False:
        lines.append('学生回答：错误。')
    return '\n'.join(lines)


def sse_event(payload: dict[str, Any]) -> str:
    return 'data: ' + json.dumps(payload, ensure_ascii=False) + '\n\n'


@app.post('/api/ai/test')
async def test_deepseek(
    x_deepseek_key: str = Header(default='', alias='X-DeepSeek-Key'),
):
    api_key = (x_deepseek_key or '').strip()
    if not api_key:
        raise HTTPException(400, '请先填写 DeepSeek API Key')
    payload = {
        'model': DEEPSEEK_MODEL,
        'messages': [{'role': 'user', 'content': '请只回复：连接成功'}],
        'max_tokens': 12,
        'temperature': 0,
        'stream': False,
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30, connect=15)) as client:
            response = await client.post(
                f'{DEEPSEEK_BASE_URL}/chat/completions',
                headers=deepseek_headers(api_key),
                json=payload,
            )
    except httpx.TimeoutException:
        raise HTTPException(504, 'DeepSeek 连接超时，请检查网络后重试')
    except httpx.RequestError:
        raise HTTPException(502, '无法连接 DeepSeek，请检查网络后重试')
    if response.status_code >= 400:
        raise HTTPException(400, deepseek_error_message(response.status_code, response.content))
    return {'ok': True, 'model': DEEPSEEK_MODEL}


@app.post('/api/ai/chat')
async def ai_chat(
    req: AIChatRequest,
    x_deepseek_key: str = Header(default='', alias='X-DeepSeek-Key'),
):
    api_key = (x_deepseek_key or '').strip()
    if not api_key:
        raise HTTPException(400, '请先填写 DeepSeek API Key')
    if not req.messages:
        raise HTTPException(400, '请先输入问题')

    with db() as conn:
        q = conn.execute(
            '''SELECT q.*, b.name AS bank_name
               FROM questions q JOIN banks b ON b.id = q.bank_id
               WHERE q.id = ?''',
            (req.question_id,),
        ).fetchone()
        if not q:
            raise HTTPException(404, '题目不存在')

    system_content = AI_SYSTEM_PROMPT + '\n\n' + ai_question_context(
        q, req.user_choice, req.user_correct, include_answer=req.answered
    )
    if req.answered:
        system_content += (
            '\n\n学生已经提交了答案，可以结合标准答案、题库解析和学生的选择进行讨论。'
        )
    else:
        system_content += (
            '\n\n学生还没有提交答案，当前没有提供标准答案和题库解析。'
            '不要直接告诉学生正确答案或最终选项；请用讲解概念、对比、例子和引导性问题，'
            '帮助学生自己判断。'
        )
    history = [
        {'role': m.role, 'content': m.content}
        for m in req.messages[-12:]
    ]
    payload = {
        'model': DEEPSEEK_MODEL,
        'messages': [{'role': 'system', 'content': system_content}, *history],
        'max_tokens': 1400,
        'temperature': 0.4,
        'stream': True,
    }

    async def generate():
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(120, connect=15, write=20, pool=20)
            ) as client:
                async with client.stream(
                    'POST',
                    f'{DEEPSEEK_BASE_URL}/chat/completions',
                    headers=deepseek_headers(api_key),
                    json=payload,
                ) as response:
                    if response.status_code >= 400:
                        body = await response.aread()
                        yield sse_event({'error': deepseek_error_message(response.status_code, body)})
                        return
                    async for line in response.aiter_lines():
                        if not line.startswith('data:'):
                            continue
                        raw = line[5:].strip()
                        if raw == '[DONE]':
                            yield sse_event({'done': True})
                            return
                        try:
                            data = json.loads(raw)
                            delta = (data.get('choices') or [{}])[0].get('delta') or {}
                            content = delta.get('content')
                        except Exception:
                            continue
                        if content:
                            yield sse_event({'delta': content})
                    yield sse_event({'done': True})
        except httpx.TimeoutException:
            yield sse_event({'error': 'DeepSeek 响应超时，请稍后重试'})
        except httpx.RequestError:
            yield sse_event({'error': '无法连接 DeepSeek，请检查网络后重试'})
        except Exception:
            yield sse_event({'error': 'AI 服务暂时不可用，请稍后重试'})

    return StreamingResponse(
        generate(),
        media_type='text/event-stream',
        headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'},
    )


def record_answer(conn: sqlite3.Connection, q: sqlite3.Row, chosen: str,
                  session_id: str | None) -> dict[str, Any]:
    correct = is_correct(q['qtype'], q['answer'], chosen)
    conn.execute(
        '''INSERT INTO attempts(question_id, session_id, chosen, correct, created_at)
           VALUES(?,?,?,?,?)''',
        (q['id'], session_id, chosen, 1 if correct else 0, now()),
    )
    if session_id:
        conn.execute('UPDATE sessions SET correct = correct + ? WHERE id = ?',
                     (1 if correct else 0, session_id))
    wrong = conn.execute('SELECT * FROM wrong WHERE question_id = ?', (q['id'],)).fetchone()
    auto_mastered = False
    wrong_count = 0
    mastered = 0
    if correct:
        if wrong:
            streak = (wrong['correct_streak'] or 0) + 1
            mastered = 1 if streak >= 2 else (wrong['mastered'] or 0)
            auto_mastered = bool(mastered and not wrong['mastered'])
            conn.execute(
                '''UPDATE wrong SET correct_streak = ?, mastered = ?,
                   last_answer = ? WHERE question_id = ?''',
                (streak, mastered, chosen, q['id']),
            )
            wrong_count = wrong['wrong_count']
    else:
        if wrong:
            wrong_count = (wrong['wrong_count'] or 0) + 1
            conn.execute(
                '''UPDATE wrong SET wrong_count = ?, correct_streak = 0,
                   mastered = 0, last_wrong = ?, last_answer = ?
                   WHERE question_id = ?''',
                (wrong_count, now(), chosen, q['id']),
            )
        else:
            wrong_count = 1
            conn.execute(
                '''INSERT INTO wrong(question_id, wrong_count, correct_streak,
                   mastered, last_wrong, last_answer) VALUES(?,?,?,?,?,?)''',
                (q['id'], 1, 0, 0, now(), chosen),
            )
    maybe_checkin(conn)
    return {
        'question_id': q['id'],
        'correct': correct,
        'answer': q['answer'],
        'explanation': q['explanation'],
        'qtype': q['qtype'],
        'chosen': chosen,
        'wrong_count': wrong_count,
        'mastered': bool(mastered),
        'auto_mastered': auto_mastered,
    }


def save_exam_history(conn: sqlite3.Connection, session_id: str,
                      answers: list[Any]) -> None:
    session = conn.execute(
        'SELECT * FROM sessions WHERE id = ?', (session_id,)
    ).fetchone()
    details: list[dict[str, Any]] = []
    objective_correct = 0
    subjective_count = 0
    bank_id = session['bank_id'] if session else None
    bank_name = ''
    chapter = session['chapter'] if session else None

    for item in answers:
        q = conn.execute(
            '''SELECT q.*, b.name AS bank_name FROM questions q
               JOIN banks b ON b.id = q.bank_id WHERE q.id = ?''',
            (item.question_id,),
        ).fetchone()
        if not q:
            continue
        if not bank_name:
            bank_name = q['bank_name']
        if bank_id is None:
            bank_id = q['bank_id']
        subjective = q['qtype'] in SUBJECTIVE_TYPES
        chosen = (item.chosen or '') if subjective else normalize_choice(item.chosen)
        correct = None
        if subjective:
            subjective_count += 1
        else:
            correct = is_correct(q['qtype'], q['answer'], chosen)
            if correct:
                objective_correct += 1
        details.append({
            'question_id': q['id'],
            'qtype': q['qtype'],
            'chapter': q['chapter'],
            'stem': q['stem'],
            'options': parse_options(q['options_json']),
            'answer': q['answer'],
            'explanation': q['explanation'],
            'chosen': chosen,
            'correct': correct,
            'subjective': subjective,
            'self_grade': None,
        })

    submitted_at = now()
    finished_at = submitted_at if subjective_count == 0 and details else None
    conn.execute(
        '''INSERT INTO exam_history
           (session_id, mode, created_at, submitted_at, finished_at, bank_id,
            bank_name, chapter, total, objective_correct, subjective_count,
            final_correct, details_json)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(session_id) DO UPDATE SET
             submitted_at = excluded.submitted_at,
             finished_at = excluded.finished_at,
             details_json = excluded.details_json''',
        (
            session_id,
            (session['mode'] if session else 'exam') or 'exam',
            (session['created_at'] if session else submitted_at),
            submitted_at,
            finished_at,
            bank_id,
            bank_name,
            chapter or '',
            len(details),
            objective_correct,
            subjective_count,
            objective_correct,
            json.dumps(details, ensure_ascii=False),
        ),
    )


def update_exam_history_selfgrade(conn: sqlite3.Connection, session_id: str | None,
                                  question_id: int, chosen: str) -> None:
    if not session_id or chosen not in ('__self_ok__', '__self_no__'):
        return
    row = conn.execute(
        'SELECT details_json FROM exam_history WHERE session_id = ?', (session_id,)
    ).fetchone()
    if not row:
        return
    try:
        details = json.loads(row['details_json'] or '[]')
    except Exception:
        return
    changed = False
    for item in details:
        if int(item.get('question_id', -1)) == int(question_id) and item.get('subjective'):
            item['self_grade'] = 'ok' if chosen == '__self_ok__' else 'no'
            item['correct'] = chosen == '__self_ok__'
            changed = True
            break
    if not changed:
        return
    final_correct = sum(1 for item in details if item.get('correct') is True)
    pending = any(item.get('subjective') and not item.get('self_grade') for item in details)
    finished_at = None if pending else now()
    conn.execute(
        '''UPDATE exam_history
           SET final_correct = ?, finished_at = ?, details_json = ?
           WHERE session_id = ?''',
        (final_correct, finished_at, json.dumps(details, ensure_ascii=False), session_id),
    )


def exam_history_summary(row: sqlite3.Row) -> dict[str, Any]:
    try:
        details = json.loads(row['details_json'] or '[]')
    except Exception:
        details = []
    pending = sum(1 for item in details if item.get('subjective') and not item.get('self_grade'))
    total = row['total'] or 0
    final_correct = row['final_correct'] or 0
    return {
        'session_id': row['session_id'],
        'mode': row['mode'],
        'created_at': row['created_at'],
        'submitted_at': row['submitted_at'],
        'finished_at': row['finished_at'],
        'bank_id': row['bank_id'],
        'bank_name': row['bank_name'],
        'chapter': row['chapter'],
        'total': total,
        'objective_correct': row['objective_correct'] or 0,
        'subjective_count': row['subjective_count'] or 0,
        'pending': pending,
        'final_correct': final_correct,
        'score': round(final_correct / total * 100, 1) if total else 0,
    }


@app.post('/api/answer')
def submit_answer(req: AnswerRequest):
    chosen = normalize_choice(req.chosen)
    with db() as conn:
        q = conn.execute(
            '''SELECT q.*, b.name AS bank_name FROM questions q
               JOIN banks b ON b.id = q.bank_id WHERE q.id = ?''', (req.question_id,)
        ).fetchone()
        if not q:
            raise HTTPException(404, '题目不存在')
        result = record_answer(conn, q, chosen, req.session_id)
        update_exam_history_selfgrade(conn, req.session_id, req.question_id, chosen)
        return result


@app.post('/api/exam/submit')
def submit_exam(req: ExamSubmitRequest):
    objective_results = []
    subjective = []
    session_id = req.session_id or uuid.uuid4().hex
    with db() as conn:
        for item in req.answers:
            q = conn.execute(
                '''SELECT q.*, b.name AS bank_name FROM questions q
                   JOIN banks b ON b.id = q.bank_id WHERE q.id = ?''',
                (item.question_id,),
            ).fetchone()
            if not q:
                continue
            if q['qtype'] in SUBJECTIVE_TYPES:
                subjective.append({
                    'question_id': q['id'],
                    'qtype': q['qtype'],
                    'answer': q['answer'],
                    'explanation': q['explanation'],
                })
                continue
            chosen = normalize_choice(item.chosen)
            objective_results.append(record_answer(conn, q, chosen, session_id))
        save_exam_history(conn, session_id, req.answers)
    return {
        'results': objective_results,
        'subjective': subjective,
        'session_id': session_id,
    }


@app.get('/api/exam/history')
def exam_history(limit: int = 20):
    limit = max(1, min(int(limit), 100))
    with db() as conn:
        rows = conn.execute(
            '''SELECT * FROM exam_history
               ORDER BY submitted_at DESC, session_id DESC LIMIT ?''',
            (limit,),
        ).fetchall()
        return {'exams': [exam_history_summary(row) for row in rows]}


@app.get('/api/exam/history/{session_id}')
def exam_history_detail(session_id: str):
    with db() as conn:
        row = conn.execute(
            'SELECT * FROM exam_history WHERE session_id = ?', (session_id,)
        ).fetchone()
        if not row:
            raise HTTPException(404, '考试记录不存在')
        data = exam_history_summary(row)
        try:
            data['details'] = json.loads(row['details_json'] or '[]')
        except Exception:
            data['details'] = []
        return data


@app.get('/api/wrong/meta')
def wrong_meta(bank_id: int | None = None):
    where = ['w.mastered = 0']
    params: list[Any] = []
    if bank_id:
        where.append('q.bank_id = ?')
        params.append(bank_id)
    with db() as conn:
        chapters = rows_to_list(conn.execute(f'''
            SELECT q.chapter, COUNT(*) AS count
            FROM wrong w JOIN questions q ON q.id = w.question_id
            WHERE {' AND '.join(where)}
            GROUP BY q.chapter ORDER BY q.chapter
        ''', params).fetchall())
        types = rows_to_list(conn.execute(f'''
            SELECT q.qtype, COUNT(*) AS count
            FROM wrong w JOIN questions q ON q.id = w.question_id
            WHERE {' AND '.join(where)}
            GROUP BY q.qtype ORDER BY q.qtype
        ''', params).fetchall())
    return {'chapters': chapters, 'types': types}


@app.get('/api/wrong')
def wrong_book(bank_id: int | None = None, chapter: str | None = None,
               qtype: str | None = None, include_mastered: bool = False):
    where = ['1=1']
    params: list[Any] = []
    if bank_id:
        where.append('q.bank_id = ?')
        params.append(bank_id)
    if chapter:
        where.append('q.chapter = ?')
        params.append(chapter)
    if qtype:
        where.append('q.qtype = ?')
        params.append(qtype)
    if not include_mastered:
        where.append('w.mastered = 0')
    with db() as conn:
        rows = conn.execute(f'''
            SELECT q.*, b.name AS bank_name, w.wrong_count, w.correct_streak,
                   w.mastered, w.last_wrong, w.last_answer,
                   COALESCE(n.content, '') AS note,
                   EXISTS(SELECT 1 FROM favorites f WHERE f.note_key = q.qhash) AS is_favorite
            FROM wrong w
            JOIN questions q ON q.id = w.question_id
            JOIN banks b ON b.id = q.bank_id
            LEFT JOIN notes n ON n.note_key = q.qhash
            WHERE {' AND '.join(where)}
            ORDER BY w.mastered ASC, w.wrong_count DESC, w.last_wrong DESC
        ''', params).fetchall()
        questions = []
        for r in rows:
            item = question_full(r)
            item.update({
                'wrong_count': r['wrong_count'],
                'mastered': bool(r['mastered']),
                'last_wrong': r['last_wrong'],
                'last_answer': r['last_answer'],
            })
            questions.append(item)
        return {'questions': questions}


@app.post('/api/wrong/{question_id}/master')
def master_wrong(question_id: int, req: MasterRequest):
    with db() as conn:
        if not conn.execute('SELECT 1 FROM wrong WHERE question_id = ?', (question_id,)).fetchone():
            raise HTTPException(404, '这道题不在错题本里')
        conn.execute(
            'UPDATE wrong SET mastered = ?, correct_streak = ? WHERE question_id = ?',
            (1 if req.mastered else 0, 2 if req.mastered else 0, question_id),
        )
    return {'ok': True, 'mastered': req.mastered}


@app.post('/api/reset-records')
def reset_records():
    """Clear practice history but keep all banks and questions."""
    with db() as conn:
        conn.execute('DELETE FROM attempts')
        conn.execute('DELETE FROM wrong')
        conn.execute('DELETE FROM sessions')
        conn.execute('DELETE FROM checkins')
        conn.execute('DELETE FROM checkin_makeups')
        conn.execute('DELETE FROM exam_history')
    return {'ok': True}


@app.get('/api/checkin')
def get_checkin():
    with db() as conn:
        maybe_checkin(conn)
        return checkin_summary(conn)


@app.post('/api/checkin/goal')
def set_checkin_goal(req: CheckinGoalRequest):
    with db() as conn:
        set_setting(conn, 'daily_goal', str(req.goal))
        maybe_checkin(conn)
        return checkin_summary(conn)


@app.post('/api/checkin/makeup')
def make_up_checkin():
    with db() as conn:
        today = learning_day()
        today_date = date.fromisoformat(today)
        yesterday = (today_date - timedelta(days=1)).isoformat()
        month = today[:7]
        if conn.execute('SELECT 1 FROM checkins WHERE day = ?', (yesterday,)).fetchone():
            raise HTTPException(400, '昨天已经打卡，不需要补签')
        if conn.execute('SELECT 1 FROM checkin_makeups WHERE month = ?', (month,)).fetchone():
            raise HTTPException(400, '本月补签次数已用完')
        goal = daily_goal(conn)
        count = daily_question_count(conn, yesterday)
        conn.execute(
            'INSERT INTO checkins(day, goal, question_count, created_at) VALUES(?,?,?,?)',
            (yesterday, goal, count, now()),
        )
        conn.execute(
            'INSERT INTO checkin_makeups(month, day, created_at) VALUES(?,?,?)',
            (month, yesterday, now()),
        )
        return checkin_summary(conn)


@app.get('/api/stats')
def stats():
    with db() as conn:
        totals = conn.execute('''
            SELECT
              (SELECT COUNT(*) FROM banks) AS banks,
              (SELECT COUNT(*) FROM questions) AS questions,
              (SELECT COUNT(*) FROM attempts) AS attempts,
              (SELECT COUNT(*) FROM attempts WHERE correct = 1) AS correct,
              (SELECT COUNT(*) FROM wrong WHERE mastered = 0) AS wrong_active,
              (SELECT COUNT(*) FROM wrong WHERE mastered = 1) AS mastered
        ''').fetchone()
        per_bank = rows_to_list(conn.execute('''
            SELECT b.id, b.name, b.question_count,
                   COUNT(at.id) AS attempts,
                   COALESCE(SUM(CASE WHEN at.correct = 1 THEN 1 ELSE 0 END), 0) AS correct,
                   (SELECT COUNT(*) FROM wrong w
                      JOIN questions wq ON wq.id = w.question_id
                     WHERE wq.bank_id = b.id) AS wrong_total,
                   (SELECT COUNT(*) FROM wrong w
                      JOIN questions wq ON wq.id = w.question_id
                     WHERE wq.bank_id = b.id AND w.mastered = 1) AS mastered
            FROM banks b
            LEFT JOIN questions q ON q.bank_id = b.id
            LEFT JOIN attempts at ON at.question_id = q.id
            GROUP BY b.id ORDER BY b.id DESC
        ''').fetchall())
        for b in per_bank:
            b['accuracy'] = round((b['correct'] / b['attempts']) * 100, 1) if b['attempts'] else 0
        per_chapter = rows_to_list(conn.execute('''
            SELECT q.bank_id, b.name AS bank_name, q.chapter,
                   COUNT(at.id) AS attempts,
                   COALESCE(SUM(CASE WHEN at.correct = 1 THEN 1 ELSE 0 END), 0) AS correct
            FROM questions q
            JOIN banks b ON b.id = q.bank_id
            LEFT JOIN attempts at ON at.question_id = q.id
            GROUP BY q.bank_id, q.chapter
            HAVING attempts > 0
            ORDER BY b.id DESC, q.chapter
        ''').fetchall())
        for c in per_chapter:
            c['accuracy'] = round((c['correct'] / c['attempts']) * 100, 1) if c['attempts'] else 0
        per_type = rows_to_list(conn.execute('''
            SELECT q.qtype,
                   COUNT(at.id) AS attempts,
                   COALESCE(SUM(CASE WHEN at.correct = 1 THEN 1 ELSE 0 END), 0) AS correct
            FROM questions q
            LEFT JOIN attempts at ON at.question_id = q.id
            GROUP BY q.qtype
            HAVING attempts > 0
        ''').fetchall())
        for t in per_type:
            t['accuracy'] = round((t['correct'] / t['attempts']) * 100, 1) if t['attempts'] else 0
        per_type_by_bank = rows_to_list(conn.execute('''
            SELECT q.bank_id, q.qtype,
                   COUNT(at.id) AS attempts,
                   COALESCE(SUM(CASE WHEN at.correct = 1 THEN 1 ELSE 0 END), 0) AS correct
            FROM questions q
            LEFT JOIN attempts at ON at.question_id = q.id
            GROUP BY q.bank_id, q.qtype
            HAVING attempts > 0
        ''').fetchall())
        for t in per_type_by_bank:
            t['accuracy'] = round((t['correct'] / t['attempts']) * 100, 1) if t['attempts'] else 0
        total = dict(totals)
        total['accuracy'] = round((total['correct'] / total['attempts']) * 100, 1) if total['attempts'] else 0
        return {
            'total': total,
            'per_bank': per_bank,
            'per_chapter': per_chapter,
            'per_type': per_type,
            'per_type_by_bank': per_type_by_bank,
        }


@app.get('/')
def index():
    return FileResponse(STATIC_DIR / 'index.html')


app.mount('/static', StaticFiles(directory=STATIC_DIR), name='static')


if __name__ == '__main__':
    import uvicorn
    uvicorn.run('app:app', host='127.0.0.1', port=8766, reload=False)
