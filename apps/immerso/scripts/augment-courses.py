#!/usr/bin/env python3
"""按设计文档扩充 courses.json：
- 日语：振假名（kana 全句读音 + furigana 分段注音）
- 德语：名词性别色标（gender: m/f/n）
- 新增题型：dictation（听写）/ cloze（完形填空），只用已教授内容
"""
import json
import os
from collections import OrderedDict

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'content', 'courses.json')
doc = json.load(open(PATH, encoding='utf-8'), object_pairs_hook=OrderedDict)

# ---------- 日语：kana（含汉字时才标注读音） ----------
JA_KANA = {
    'ja-u1-l2': {
        'なまえ': 'なまえ',
        'わたしは アナ です': 'わたしは アナ です',
        'お元気ですか': 'おげんきですか',
    },
    'ja-u1-l4': {
        'りんご': 'りんご', 'みず': 'みず', '本': 'ほん',
        '本があります': 'ほんがあります', '水を飲みます': 'みずをのみます',
    },
    'ja-u1-l5': {
        '赤': 'あか', '青': 'あお', '緑': 'みどり', '黄色': 'きいろ',
        '赤いりんご': 'あかいりんご', '青い本': 'あおいほん',
    },
}

# ---------- 日语：furigana 分段注音（LingTextRenderer 的 ruby 渲染数据） ----------
JA_FURIGANA = {
    'ja-u1-l2': {
        'お元気ですか': [
            {'text': 'お'}, {'text': '元気', 'kana': 'げんき'}, {'text': 'ですか'},
        ],
    },
    'ja-u1-l4': {
        '本があります': [{'text': '本', 'kana': 'ほん'}, {'text': 'があります'}],
        '水を飲みます': [
            {'text': '水', 'kana': 'みず'}, {'text': 'を'},
            {'text': '飲', 'kana': 'の'}, {'text': 'みます'},
        ],
    },
    'ja-u1-l5': {
        '赤いりんご': [{'text': '赤', 'kana': 'あ'}, {'text': 'い'}, {'text': 'りんご'}],
        '青い本': [{'text': '青', 'kana': 'あ'}, {'text': 'い'}, {'text': '本', 'kana': 'ほん'}],
    },
}

# ---------- 德语：名词性别 ----------
DE_GENDER = {
    'de-u1-l2': {'Name': 'm'},
    'de-u1-l4': {'Apfel': 'm', 'Wasser': 'n', 'Brot': 'n', 'Buch': 'n'},
}

# ---------- 新增题型（插在 speak 之前） ----------
NEW_SCREENS = {
    'ja-u1-l1': [
        {'type': 'dictation', 'scene': '👋', 'text': 'こんにちは'},
    ],
    'ja-u1-l2': [
        {'type': 'dictation', 'scene': '🧒', 'text': 'わたしは アナ です', 'kana': 'わたしは アナ です'},
        {'type': 'cloze', 'scene': '🧒', 'text': 'わたしは アナ です', 'answer': 'アナ'},
    ],
    'ja-u1-l3': [
        {'type': 'dictation', 'scene': '1️⃣2️⃣3️⃣', 'text': 'いち に さん'},
        {'type': 'cloze', 'scene': '1️⃣2️⃣3️⃣', 'text': 'いち に さん', 'answer': 'に'},
    ],
    'ja-u1-l4': [
        {'type': 'dictation', 'scene': '🙋📕', 'text': '本があります', 'kana': 'ほんがあります'},
        {'type': 'cloze', 'scene': '🙋📕', 'text': '本があります', 'answer': '本', 'kana': 'ほんがあります'},
    ],
    'ja-u1-l5': [
        {'type': 'dictation', 'scene': '🍎', 'text': '赤いりんご', 'kana': 'あかいりんご'},
        {'type': 'cloze', 'scene': '📕', 'text': '青い本', 'answer': '青', 'kana': 'あおいほん'},
    ],
    'de-u1-l1': [
        {'type': 'dictation', 'scene': '👋', 'text': 'Hallo'},
    ],
    'de-u1-l2': [
        {'type': 'dictation', 'scene': '🧒', 'text': 'Ich heiße Ana'},
        {'type': 'cloze', 'scene': '🧒', 'text': 'Ich heiße Ana', 'answer': 'Ana'},
    ],
    'de-u1-l3': [
        {'type': 'dictation', 'scene': '1️⃣2️⃣3️⃣', 'text': 'eins zwei drei'},
        {'type': 'cloze', 'scene': '1️⃣2️⃣3️⃣', 'text': 'eins zwei drei', 'answer': 'zwei'},
    ],
    'de-u1-l4': [
        {'type': 'dictation', 'scene': '🙋📕', 'text': 'Ich habe ein Buch'},
        {'type': 'cloze', 'scene': '🙋📕', 'text': 'Ich habe ein Buch', 'answer': 'Buch', 'gender': 'n'},
    ],
    'de-u1-l5': [
        {'type': 'dictation', 'scene': '🍎', 'text': 'roter Apfel'},
        {'type': 'cloze', 'scene': '📕', 'text': 'blaues Buch', 'answer': 'Buch', 'gender': 'n'},
    ],
}

added = 0
for course in doc['courses']:
    lang_map = JA_KANA if course['id'] == 'ja' else {}
    furi_map = JA_FURIGANA if course['id'] == 'ja' else {}
    gender_map = DE_GENDER if course['id'] == 'de' else {}
    for unit in course.get('units', []):
        for lesson in unit.get('lessons', []):
            lid = lesson['id']
            for screen in lesson['screens']:
                text = screen.get('text')
                if text and text in lang_map.get(lid, {}):
                    screen['kana'] = lang_map[lid][text]
                if text and text in furi_map.get(lid, {}):
                    screen['furigana'] = furi_map[lid][text]
                if text and text in gender_map.get(lid, {}):
                    screen['gender'] = gender_map[lid][text]
            # 在第一个 speak 之前插入新题型（幂等：已存在同类型同文本的页则跳过）
            insert_at = next((i for i, s in enumerate(lesson['screens']) if s['type'] == 'speak'), len(lesson['screens']))
            for offset, scr in enumerate(NEW_SCREENS.get(lid, [])):
                exists = any(
                    s.get('type') == scr['type'] and s.get('text') == scr['text'] and s.get('answer') == scr.get('answer')
                    for s in lesson['screens']
                )
                if exists:
                    continue
                lesson['screens'].insert(insert_at + offset, scr)
                added += 1

with open(PATH, 'w', encoding='utf-8') as f:
    json.dump(doc, f, ensure_ascii=False, indent=2)
    f.write('\n')
print(f'inserted {added} new screens')
