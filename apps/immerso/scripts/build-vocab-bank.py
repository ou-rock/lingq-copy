#!/usr/bin/env python3
"""生成高频词汇库（设计文档「主题音频闪卡 Flashcards：覆盖 500+ 细分场景的高频词汇卡片」）。

每语种约 80 个 A1 高频词，字段对齐设计文档的概念/词条模型：
  text / scene（概念图，当前用 emoji 场景）/ kana（振假名）/ gender（德语性别）
  / domain（知识域标签）/ cefr_level
脚本幂等：直接生成 content/vocab-bank.json。
"""
import json
import os
from collections import OrderedDict

# (text, scene, kana, gender, domain)
JA_WORDS = [
    # 自然
    ('空', '🌌', 'そら', '', 'nature'), ('海', '🌊', 'うみ', '', 'nature'),
    ('山', '⛰', 'やま', '', 'nature'), ('川', '🏞', 'かわ', '', 'nature'),
    ('木', '🌳', 'き', '', 'nature'), ('花', '🌸', 'はな', '', 'nature'),
    ('星', '⭐', 'ほし', '', 'nature'), ('月', '🌙', 'つき', '', 'nature'),
    ('太陽', '☀️', 'たいよう', '', 'nature'), ('雲', '☁️', 'くも', '', 'nature'),
    ('雨', '🌧', 'あめ', '', 'nature'), ('雪', '❄️', 'ゆき', '', 'nature'),
    ('風', '🌬', 'かぜ', '', 'nature'), ('火', '🔥', 'ひ', '', 'nature'),
    ('土', '🪨', 'つち', '', 'nature'),
    # 身体
    ('頭', '🧠', 'あたま', '', 'body'), ('手', '✋', 'て', '', 'body'),
    ('足', '🦶', 'あし', '', 'body'), ('目', '👁', 'め', '', 'body'),
    ('耳', '👂', 'みみ', '', 'body'), ('口', '👄', 'くち', '', 'body'),
    ('心', '❤️', 'こころ', '', 'body'), ('顔', '😊', 'かお', '', 'body'),
    # 家庭
    ('机', '🪑', 'つくえ', '', 'home'), ('椅子', '💺', 'いす', '', 'home'),
    ('ドア', '🚪', '', '', 'home'), ('窓', '🪟', 'まど', '', 'home'),
    ('鍵', '🔑', 'かぎ', '', 'home'), ('時計', '🕐', 'とけい', '', 'home'),
    ('電話', '📞', 'でんわ', '', 'home'), ('財布', '👛', 'さいふ', '', 'home'),
    ('ベッド', '🛏', '', '', 'home'), ('台所', '🏠', 'だいどころ', '', 'home'),
    # 衣物
    ('服', '👕', 'ふく', '', 'clothes'), ('靴', '👟', 'くつ', '', 'clothes'),
    ('帽子', '🧢', 'ぼうし', '', 'clothes'), ('眼鏡', '👓', 'めがね', '', 'clothes'),
    ('傘', '☂️', 'かさ', '', 'clothes'), ('鞄', '👜', 'かばん', '', 'clothes'),
    # 动物
    ('猫', '🐱', 'ねこ', '', 'animals'), ('鳥', '🐦', 'とり', '', 'animals'),
    ('馬', '🐴', 'うま', '', 'animals'), ('虫', '🐛', 'むし', '', 'animals'),
    ('犬', '🐶', 'いぬ', '', 'animals'),
    # 城市
    ('道', '🛣', 'みち', '', 'city'), ('橋', '🌉', 'はし', '', 'city'),
    ('公園', '🏞', 'こうえん', '', 'city'), ('病院', '🏥', 'びょういん', '', 'city'),
    ('銀行', '🏦', 'ぎんこう', '', 'city'), ('郵便局', '🏤', 'ゆうびんきょく', '', 'city'),
    ('図書館', '📚', 'としょかん', '', 'city'), ('美術館', '🖼', 'びじゅつかん', '', 'city'),
    ('駅', '🚉', 'えき', '', 'city'), ('店', '🏪', 'みせ', '', 'city'),
    # 时间
    ('朝', '🌅', 'あさ', '', 'time'), ('昼', '🌞', 'ひる', '', 'time'),
    ('夕方', '🌆', 'ゆうがた', '', 'time'), ('夜', '🌙', 'よる', '', 'time'),
    ('時間', '⏳', 'じかん', '', 'time'), ('分', '⏱', 'ふん', '', 'time'),
    ('年', '📅', 'ねん', '', 'time'), ('日', '📆', 'ひ', '', 'time'),
    ('今日', '📅', 'きょう', '', 'time'), ('明日', '📆', 'あした', '', 'time'),
    # 形容与抽象
    ('暇', '😌', 'ひま', '', 'abstract'), ('好き', '😍', 'すき', '', 'abstract'),
    ('嫌い', '😖', 'きらい', '', 'abstract'), ('大事', '💎', 'だいじ', '', 'abstract'),
    ('大変', '😰', 'たいへん', '', 'abstract'), ('便利', '👍', 'べんり', '', 'abstract'),
    ('有名', '🌟', 'ゆうめい', '', 'abstract'), ('元気', '💪', 'げんき', '', 'abstract'),
    # 动词
    ('書きます', '✍️', 'かきます', '', 'verbs'), ('話します', '🗣', 'はなします', '', 'verbs'),
    ('働きます', '💼', 'はたらきます', '', 'verbs'), ('休みます', '😴', 'やすみます', '', 'verbs'),
    ('起きます', '⏰', 'おきます', '', 'verbs'), ('会います', '🤝', 'あいます', '', 'verbs'),
    ('待ちます', '⏳', 'まちます', '', 'verbs'), ('開けます', '🔓', 'あけます', '', 'verbs'),
    ('閉めます', '🔒', 'しめます', '', 'verbs'), ('使います', '🔧', 'つかいます', '', 'verbs'),
    ('持ちます', '🤲', 'もちます', '', 'verbs'), ('置きます', '📦', 'おきます', '', 'verbs'),
    ('思います', '💭', 'おもいます', '', 'verbs'), ('分かります', '💡', 'わかります', '', 'verbs'),
]

DE_WORDS = [
    # 自然
    ('Himmel', '🌌', '', 'm', 'nature'), ('Meer', '🌊', '', 'n', 'nature'),
    ('Berg', '⛰', '', 'm', 'nature'), ('Fluss', '🏞', '', 'm', 'nature'),
    ('Baum', '🌳', '', 'm', 'nature'), ('Blume', '🌸', '', 'f', 'nature'),
    ('Stern', '⭐', '', 'm', 'nature'), ('Mond', '🌙', '', 'm', 'nature'),
    ('Sonne', '☀️', '', 'f', 'nature'), ('Wolke', '☁️', '', 'f', 'nature'),
    ('Regen', '🌧', '', 'm', 'nature'), ('Schnee', '❄️', '', 'm', 'nature'),
    ('Wind', '🌬', '', 'm', 'nature'), ('Feuer', '🔥', '', 'n', 'nature'),
    ('Erde', '🪨', '', 'f', 'nature'),
    # 身体
    ('Kopf', '🧠', '', 'm', 'body'), ('Hand', '✋', '', 'f', 'body'),
    ('Fuß', '🦶', '', 'm', 'body'), ('Auge', '👁', '', 'n', 'body'),
    ('Ohr', '👂', '', 'n', 'body'), ('Mund', '👄', '', 'm', 'body'),
    ('Herz', '❤️', '', 'n', 'body'), ('Gesicht', '😊', '', 'n', 'body'),
    # 家庭
    ('Tisch', '🪑', '', 'm', 'home'), ('Stuhl', '💺', '', 'm', 'home'),
    ('Tür', '🚪', '', 'f', 'home'), ('Fenster', '🪟', '', 'n', 'home'),
    ('Schlüssel', '🔑', '', 'm', 'home'), ('Uhr', '🕐', '', 'f', 'home'),
    ('Telefon', '📞', '', 'n', 'home'), ('Geld', '👛', '', 'n', 'home'),
    ('Bett', '🛏', '', 'n', 'home'), ('Küche', '🏠', '', 'f', 'home'),
    # 衣物
    ('Kleidung', '👕', '', 'f', 'clothes'), ('Schuh', '👟', '', 'm', 'clothes'),
    ('Hut', '🧢', '', 'm', 'clothes'), ('Brille', '👓', '', 'f', 'clothes'),
    ('Schirm', '☂️', '', 'm', 'clothes'), ('Tasche', '👜', '', 'f', 'clothes'),
    # 动物
    ('Katze', '🐱', '', 'f', 'animals'), ('Vogel', '🐦', '', 'm', 'animals'),
    ('Pferd', '🐴', '', 'n', 'animals'), ('Tier', '🐛', '', 'n', 'animals'),
    ('Hund', '🐶', '', 'm', 'animals'),
    # 城市
    ('Straße', '🛣', '', 'f', 'city'), ('Brücke', '🌉', '', 'f', 'city'),
    ('Park', '🏞', '', 'm', 'city'), ('Krankenhaus', '🏥', '', 'n', 'city'),
    ('Bank', '🏦', '', 'f', 'city'), ('Post', '🏤', '', 'f', 'city'),
    ('Bibliothek', '📚', '', 'f', 'city'), ('Museum', '🖼', '', 'n', 'city'),
    ('Bahnhof', '🚉', '', 'm', 'city'), ('Laden', '🏪', '', 'm', 'city'),
    # 时间
    ('Morgen', '🌅', '', 'm', 'time'), ('Mittag', '🌞', '', 'm', 'time'),
    ('Abend', '🌆', '', 'm', 'time'), ('Nacht', '🌙', '', 'f', 'time'),
    ('Zeit', '⏳', '', 'f', 'time'), ('Minute', '⏱', '', 'f', 'time'),
    ('Jahr', '📅', '', 'n', 'time'), ('Tag', '📆', '', 'm', 'time'),
    ('heute', '📅', '', '', 'time'), ('morgen', '📆', '', '', 'time'),
    # 形容与抽象
    ('Zeit haben', '😌', '', '', 'abstract'), ('mögen', '😍', '', '', 'abstract'),
    ('nicht mögen', '😖', '', '', 'abstract'), ('wichtig', '💎', '', '', 'abstract'),
    ('anstrengend', '😰', '', '', 'abstract'), ('praktisch', '👍', '', '', 'abstract'),
    ('berühmt', '🌟', '', '', 'abstract'), ('fit', '💪', '', '', 'abstract'),
    # 动词
    ('schreiben', '✍️', '', '', 'verbs'), ('sprechen', '🗣', '', '', 'verbs'),
    ('arbeiten', '💼', '', '', 'verbs'), ('ausruhen', '😴', '', '', 'verbs'),
    ('aufstehen', '⏰', '', '', 'verbs'), ('treffen', '🤝', '', '', 'verbs'),
    ('warten', '⏳', '', '', 'verbs'), ('öffnen', '🔓', '', '', 'verbs'),
    ('schließen', '🔒', '', '', 'verbs'), ('benutzen', '🔧', '', '', 'verbs'),
    ('tragen', '🤲', '', '', 'verbs'), ('legen', '📦', '', '', 'verbs'),
    ('denken', '💭', '', '', 'verbs'), ('verstehen', '💡', '', '', 'verbs'),
]

DOMAIN_LABELS = {
    'nature': '自然', 'body': '身体', 'home': '家居', 'clothes': '衣物',
    'animals': '动物', 'city': '城市', 'time': '时间', 'abstract': '形容与抽象', 'verbs': '动作',
}

SPEECH_LANG = {'ja': 'ja-JP', 'de': 'de-DE'}

doc = OrderedDict([
    ('comment', '高频词汇库（主题音频闪卡）：每语种约 80 个 A1 高频词，字段对齐设计文档的概念/词条模型（scene=概念图、kana=振假名、gender=德语名词性别、domain=知识域标签、cefr_level）。'),
    ('domains', DOMAIN_LABELS),
    ('languages', {}),
])

for lang, rows in (('ja', JA_WORDS), ('de', DE_WORDS)):
    seen = set()
    words = []
    for text, scene, kana, gender, domain in rows:
        if text in seen:
            raise SystemExit(f'重复词条: {lang} {text}')
        seen.add(text)
        entry = OrderedDict([
            ('id', f'{lang}:{text}'),
            ('lang', lang),
            ('speechLang', SPEECH_LANG[lang]),
            ('text', text),
            ('scene', scene),
            ('item_type', 'word'),
            ('cefr_level', 'A1'),
            ('domain', domain),
        ])
        if kana:
            entry['kana'] = kana
        if gender:
            entry['gender'] = gender
        words.append(entry)
    doc['languages'][lang] = OrderedDict([
        ('speechLang', SPEECH_LANG[lang]),
        ('count', len(words)),
        ('words', words),
    ])

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'content', 'vocab-bank.json')
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(doc, f, ensure_ascii=False, indent=2)
    f.write('\n')
total = sum(len(v['words']) for v in doc['languages'].values())
print(f'vocab bank written: {total} words ({", ".join(f"{k}={len(v["words"])}" for k, v in doc["languages"].items())})')
