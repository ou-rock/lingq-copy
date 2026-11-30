#!/usr/bin/env python3
"""课程扩充：为日语/德语各新增「第三单元」（A1 递进，人与城市/时间）。

原则同 add-unit2.py：无翻译沉浸、严格递进（新词先 intro 再使用）、
日语带振假名、德语名词带性别。脚本幂等。
"""
import json
import os
from collections import OrderedDict

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'content', 'courses.json')
doc = json.load(open(PATH, encoding='utf-8'), object_pairs_hook=OrderedDict)

JA_UNIT3 = OrderedDict([
    ('id', 'ja-u3'),
    ('title', '第三单元 · 人与街'),
    ('lessons', [
        OrderedDict([
            ('id', 'ja-u3-l1'),
            ('title', '人と家族（人与家庭）'),
            ('screens', [
                {'type': 'intro', 'scene': '🧑‍🤝‍🧑', 'text': '友達', 'phonetic': 'to-mo-da-chi', 'kana': 'ともだち',
                 'furigana': [{'text': '友', 'kana': 'とも'}, {'text': '達', 'kana': 'だち'}]},
                {'type': 'intro', 'scene': '👨‍👩‍👧', 'text': '家族', 'phonetic': 'ka-zo-ku', 'kana': 'かぞく',
                 'furigana': [{'text': '家', 'kana': 'か'}, {'text': '族', 'kana': 'ぞく'}]},
                {'type': 'intro', 'scene': '👩‍🏫', 'text': '先生', 'phonetic': 'se-n-se-i', 'kana': 'せんせい',
                 'furigana': [{'text': '先', 'kana': 'せん'}, {'text': '生', 'kana': 'せい'}]},
                {'type': 'intro', 'scene': '🎓', 'text': '学生', 'phonetic': 'ga-ku-se-i', 'kana': 'がくせい',
                 'furigana': [{'text': '学', 'kana': 'がく'}, {'text': '生', 'kana': 'せい'}]},
                {'type': 'intro', 'scene': '🧑‍🤝‍🧑', 'text': '友達が います', 'phonetic': 'tomodachi ga i-ma-su', 'kana': 'ともだちが います'},
                {'type': 'intro', 'scene': '👩‍🏫', 'text': '先生です', 'phonetic': 'sensei desu', 'kana': 'せんせいです'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '友達'}, 'options': [{'scene': '🧑‍🤝‍🧑'}, {'scene': '👨‍👩‍👧'}, {'scene': '👩‍🏫'}, {'scene': '🎓'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '先生です'}, 'options': [{'scene': '👩‍🏫'}, {'scene': '🎓'}, {'scene': '🧑‍🤝‍🧑'}, {'scene': '👨‍👩‍👧'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '家族'}, 'options': [{'scene': '👨‍👩‍👧'}, {'scene': '🧑‍🤝‍🧑'}, {'scene': '👩‍🏫'}, {'scene': '🎓'}], 'answer': 0},
                {'type': 'build', 'scene': '🧑‍🤝‍🧑', 'words': ['友達', 'が', 'います'], 'answer': '友達が います'},
                {'type': 'dictation', 'scene': '👩‍🏫', 'text': '先生です', 'kana': 'せんせいです'},
                {'type': 'cloze', 'scene': '🧑‍🤝‍🧑', 'text': '友達が います', 'answer': '友達', 'kana': 'ともだちが います'},
                {'type': 'speak', 'scene': '👩‍🏫', 'text': '先生です', 'phonetic': 'sensei desu', 'kana': 'せんせいです'},
                {'type': 'match', 'pairs': [{'scene': '🧑‍🤝‍🧑', 'text': '友達'}, {'scene': '👨‍👩‍👧', 'text': '家族'}, {'scene': '👩‍🏫', 'text': '先生'}, {'scene': '🎓', 'text': '学生'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u3-l2'),
            ('title', '街の場所（城中场所）'),
            ('screens', [
                {'type': 'intro', 'scene': '🚉', 'text': '駅', 'phonetic': 'e-ki', 'kana': 'えき',
                 'furigana': [{'text': '駅', 'kana': 'えき'}]},
                {'type': 'intro', 'scene': '🏫', 'text': '学校', 'phonetic': 'ga-k-ko-u', 'kana': 'がっこう',
                 'furigana': [{'text': '学', 'kana': 'がっ'}, {'text': '校', 'kana': 'こう'}]},
                {'type': 'intro', 'scene': '🏢', 'text': '会社', 'phonetic': 'ka-i-sha', 'kana': 'かいしゃ',
                 'furigana': [{'text': '会', 'kana': 'かい'}, {'text': '社', 'kana': 'しゃ'}]},
                {'type': 'intro', 'scene': '🏠', 'text': '家', 'phonetic': 'i-e', 'kana': 'いえ',
                 'furigana': [{'text': '家', 'kana': 'いえ'}]},
                {'type': 'intro', 'scene': '🚉', 'text': '駅で 買います', 'phonetic': 'eki de ka-i-ma-su', 'kana': 'えきで かいます'},
                {'type': 'intro', 'scene': '🏫', 'text': '学校で 食べます', 'phonetic': 'gakkou de ta-be-ma-su', 'kana': 'がっこうで たべます'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '駅'}, 'options': [{'scene': '🚉'}, {'scene': '🏫'}, {'scene': '🏢'}, {'scene': '🏠'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '学校で 食べます'}, 'options': [{'scene': '🏫'}, {'scene': '🚉'}, {'scene': '🏢'}, {'scene': '🏠'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '会社'}, 'options': [{'scene': '🚉'}, {'scene': '🏫'}, {'scene': '🏢'}, {'scene': '🏠'}], 'answer': 2},
                {'type': 'build', 'scene': '🚉', 'words': ['駅', 'で', '買います'], 'answer': '駅で 買います'},
                {'type': 'dictation', 'scene': '🏫', 'text': '学校で 食べます', 'kana': 'がっこうで たべます'},
                {'type': 'cloze', 'scene': '🚉', 'text': '駅で 買います', 'answer': '駅', 'kana': 'えきで かいます'},
                {'type': 'speak', 'scene': '🚉', 'text': '駅で 買います', 'phonetic': 'eki de ka-i-ma-su', 'kana': 'えきで かいます'},
                {'type': 'match', 'pairs': [{'scene': '🚉', 'text': '駅'}, {'scene': '🏫', 'text': '学校'}, {'scene': '🏢', 'text': '会社'}, {'scene': '🏠', 'text': '家'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u3-l3'),
            ('title', '形容詞（形容词）'),
            ('screens', [
                {'type': 'intro', 'scene': '🆕', 'text': '新しい', 'phonetic': 'a-ta-ra-shi-i', 'kana': 'あたらしい'},
                {'type': 'intro', 'scene': '🏚', 'text': '古い', 'phonetic': 'fu-ru-i', 'kana': 'ふるい'},
                {'type': 'intro', 'scene': '🐘', 'text': '大きい', 'phonetic': 'o-o-ki-i', 'kana': 'おおきい'},
                {'type': 'intro', 'scene': '🐜', 'text': '小さい', 'phonetic': 'chi-i-sa-i', 'kana': 'ちいさい'},
                {'type': 'intro', 'scene': '📕', 'text': '新しい本', 'phonetic': 'atarashii hon', 'kana': 'あたらしいほん',
                 'furigana': [{'text': '新', 'kana': 'あたら'}, {'text': 'しい'}, {'text': '本', 'kana': 'ほん'}]},
                {'type': 'intro', 'scene': '🏪', 'text': '大きい店', 'phonetic': 'ookii mise', 'kana': 'おおきいみせ',
                 'furigana': [{'text': '大', 'kana': 'おお'}, {'text': 'きい'}, {'text': '店', 'kana': 'みせ'}]},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '新しい'}, 'options': [{'scene': '🆕'}, {'scene': '🏚'}, {'scene': '🐘'}, {'scene': '🐜'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '大きい店'}, 'options': [{'scene': '🏪'}, {'scene': '📕'}, {'scene': '🆕'}, {'scene': '🏚'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '古い'}, 'options': [{'scene': '🆕'}, {'scene': '🏚'}, {'scene': '🐘'}, {'scene': '🐜'}], 'answer': 1},
                {'type': 'build', 'scene': '📕', 'words': ['新しい', '本'], 'answer': '新しい本'},
                {'type': 'dictation', 'scene': '🏪', 'text': '大きい店', 'kana': 'おおきいみせ'},
                {'type': 'cloze', 'scene': '📕', 'text': '新しい本', 'answer': '新しい', 'kana': 'あたらしいほん'},
                {'type': 'speak', 'scene': '🏪', 'text': '大きい店', 'phonetic': 'ookii mise', 'kana': 'おおきいみせ'},
                {'type': 'match', 'pairs': [{'scene': '🆕', 'text': '新しい'}, {'scene': '🏚', 'text': '古い'}, {'scene': '🐘', 'text': '大きい'}, {'scene': '🐜', 'text': '小さい'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u3-l4'),
            ('title', '時間（时间）'),
            ('screens', [
                {'type': 'intro', 'scene': '📅', 'text': '今日', 'phonetic': 'kyo-u', 'kana': 'きょう',
                 'furigana': [{'text': '今', 'kana': 'きょ'}, {'text': '日', 'kana': 'う'}]},
                {'type': 'intro', 'scene': '📆', 'text': '明日', 'phonetic': 'a-shi-ta', 'kana': 'あした',
                 'furigana': [{'text': '明', 'kana': 'あ'}, {'text': '日', 'kana': 'した'}]},
                {'type': 'intro', 'scene': '🔁', 'text': '毎日', 'phonetic': 'ma-i-ni-chi', 'kana': 'まいにち',
                 'furigana': [{'text': '毎', 'kana': 'まい'}, {'text': '日', 'kana': 'にち'}]},
                {'type': 'intro', 'scene': '⏰', 'text': '今', 'phonetic': 'i-ma', 'kana': 'いま',
                 'furigana': [{'text': '今', 'kana': 'いま'}]},
                {'type': 'intro', 'scene': '🐟', 'text': '今日は 魚を食べます', 'phonetic': 'kyou wa sakana o ta-be-ma-su', 'kana': 'きょうは さかなをたべます'},
                {'type': 'intro', 'scene': '🍵', 'text': '毎日 お茶を飲みます', 'phonetic': 'mainichi ocha o no-mi-ma-su', 'kana': 'まいにち おちゃをのみます'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '今日'}, 'options': [{'scene': '📅'}, {'scene': '📆'}, {'scene': '🔁'}, {'scene': '⏰'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '毎日 お茶を飲みます'}, 'options': [{'scene': '🍵'}, {'scene': '🐟'}, {'scene': '📅'}, {'scene': '🔁'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '今'}, 'options': [{'scene': '📅'}, {'scene': '📆'}, {'scene': '🔁'}, {'scene': '⏰'}], 'answer': 3},
                {'type': 'build', 'scene': '🍵', 'words': ['毎日', 'お茶', 'を', '飲みます'], 'answer': '毎日 お茶を飲みます'},
                {'type': 'dictation', 'scene': '🐟', 'text': '今日は 魚を食べます', 'kana': 'きょうは さかなをたべます'},
                {'type': 'cloze', 'scene': '🍵', 'text': '毎日 お茶を飲みます', 'answer': '毎日', 'kana': 'まいにち おちゃをのみます'},
                {'type': 'speak', 'scene': '🐟', 'text': '今日は 魚を食べます', 'phonetic': 'kyou wa sakana o ta-be-ma-su', 'kana': 'きょうは さかなをたべます'},
                {'type': 'match', 'pairs': [{'scene': '📅', 'text': '今日'}, {'scene': '📆', 'text': '明日'}, {'scene': '🔁', 'text': '毎日'}, {'scene': '⏰', 'text': '今'}]},
            ]),
        ]),
    ]),
])

DE_UNIT3 = OrderedDict([
    ('id', 'de-u3'),
    ('title', '第三单元 · 人与街'),
    ('lessons', [
        OrderedDict([
            ('id', 'de-u3-l1'),
            ('title', 'Menschen（人）'),
            ('screens', [
                {'type': 'intro', 'scene': '🧑‍🤝‍🧑', 'text': 'Freund', 'phonetic': 'fʁɔɪ̯nt', 'gender': 'm'},
                {'type': 'intro', 'scene': '👨‍👩‍👧', 'text': 'Familie', 'phonetic': 'faˈmiː.li̯ə', 'gender': 'f'},
                {'type': 'intro', 'scene': '👩‍🏫', 'text': 'Lehrer', 'phonetic': 'ˈleː.ʁɐ', 'gender': 'm'},
                {'type': 'intro', 'scene': '🎓', 'text': 'Student', 'phonetic': 'ʃtuˈdɛnt', 'gender': 'm'},
                {'type': 'intro', 'scene': '🧑‍🤝‍🧑', 'text': 'Ich habe einen Freund', 'phonetic': 'ɪç ˈhaː.bə ˈaɪ.nən fʁɔɪ̯nt'},
                {'type': 'intro', 'scene': '👩‍🏫', 'text': 'Der Lehrer trinkt Tee', 'phonetic': 'deːɐ ˈleː.ʁɐ tʁɪŋkt teː'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Freund'}, 'options': [{'scene': '🧑‍🤝‍🧑'}, {'scene': '👨‍👩‍👧'}, {'scene': '👩‍🏫'}, {'scene': '🎓'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Der Lehrer trinkt Tee'}, 'options': [{'scene': '👩‍🏫'}, {'scene': '🎓'}, {'scene': '🧑‍🤝‍🧑'}, {'scene': '👨‍👩‍👧'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Familie'}, 'options': [{'scene': '👨‍👩‍👧'}, {'scene': '🧑‍🤝‍🧑'}, {'scene': '👩‍🏫'}, {'scene': '🎓'}], 'answer': 0},
                {'type': 'build', 'scene': '🧑‍🤝‍🧑', 'words': ['Ich', 'habe', 'einen', 'Freund'], 'answer': 'Ich habe einen Freund'},
                {'type': 'dictation', 'scene': '👩‍🏫', 'text': 'Der Lehrer trinkt Tee'},
                {'type': 'cloze', 'scene': '🧑‍🤝‍🧑', 'text': 'Ich habe einen Freund', 'answer': 'Freund', 'gender': 'm'},
                {'type': 'speak', 'scene': '🧑‍🤝‍🧑', 'text': 'Ich habe einen Freund', 'phonetic': 'ɪç ˈhaː.bə ˈaɪ.nən fʁɔɪ̯nt'},
                {'type': 'match', 'pairs': [{'scene': '🧑‍🤝‍🧑', 'text': 'Freund'}, {'scene': '👨‍👩‍👧', 'text': 'Familie'}, {'scene': '👩‍🏫', 'text': 'Lehrer'}, {'scene': '🎓', 'text': 'Student'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u3-l2'),
            ('title', 'Orte（地点）'),
            ('screens', [
                {'type': 'intro', 'scene': '🚉', 'text': 'Bahnhof', 'phonetic': 'ˈbaːn.hoːf', 'gender': 'm'},
                {'type': 'intro', 'scene': '🏫', 'text': 'Schule', 'phonetic': 'ˈʃuː.lə', 'gender': 'f'},
                {'type': 'intro', 'scene': '🏢', 'text': 'Büro', 'phonetic': 'byˈʁoː', 'gender': 'n'},
                {'type': 'intro', 'scene': '🏠', 'text': 'Haus', 'phonetic': 'haʊ̯s', 'gender': 'n'},
                {'type': 'intro', 'scene': '🏫', 'text': 'Ich gehe zur Schule', 'phonetic': 'ɪç ˈɡeːə t͡suːɐ ˈʃuː.lə'},
                {'type': 'intro', 'scene': '🏢', 'text': 'Ich arbeite im Büro', 'phonetic': 'ɪç ˈaʁ.baɪ.tə ɪm byˈʁoː'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Bahnhof'}, 'options': [{'scene': '🚉'}, {'scene': '🏫'}, {'scene': '🏢'}, {'scene': '🏠'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich gehe zur Schule'}, 'options': [{'scene': '🏫'}, {'scene': '🚉'}, {'scene': '🏢'}, {'scene': '🏠'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Büro'}, 'options': [{'scene': '🚉'}, {'scene': '🏫'}, {'scene': '🏢'}, {'scene': '🏠'}], 'answer': 2},
                {'type': 'build', 'scene': '🏫', 'words': ['Ich', 'gehe', 'zur', 'Schule'], 'answer': 'Ich gehe zur Schule'},
                {'type': 'dictation', 'scene': '🏢', 'text': 'Ich arbeite im Büro'},
                {'type': 'cloze', 'scene': '🏫', 'text': 'Ich gehe zur Schule', 'answer': 'Schule', 'gender': 'f'},
                {'type': 'speak', 'scene': '🏫', 'text': 'Ich gehe zur Schule', 'phonetic': 'ɪç ˈɡeːə t͡suːɐ ˈʃuː.lə'},
                {'type': 'match', 'pairs': [{'scene': '🚉', 'text': 'Bahnhof'}, {'scene': '🏫', 'text': 'Schule'}, {'scene': '🏢', 'text': 'Büro'}, {'scene': '🏠', 'text': 'Haus'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u3-l3'),
            ('title', 'Adjektive（形容词）'),
            ('screens', [
                {'type': 'intro', 'scene': '🆕', 'text': 'neu', 'phonetic': 'nɔʏ̯'},
                {'type': 'intro', 'scene': '🏚', 'text': 'alt', 'phonetic': 'alt'},
                {'type': 'intro', 'scene': '🐘', 'text': 'groß', 'phonetic': 'ɡʁoːs'},
                {'type': 'intro', 'scene': '🐜', 'text': 'klein', 'phonetic': 'klaɪ̯n'},
                {'type': 'intro', 'scene': '📕', 'text': 'Das Buch ist neu', 'phonetic': 'das buːx ɪst nɔʏ̯'},
                {'type': 'intro', 'scene': '🏪', 'text': 'Der Laden ist groß', 'phonetic': 'deːɐ ˈlaː.dən ɪst ɡʁoːs'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'neu'}, 'options': [{'scene': '🆕'}, {'scene': '🏚'}, {'scene': '🐘'}, {'scene': '🐜'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Der Laden ist groß'}, 'options': [{'scene': '🏪'}, {'scene': '📕'}, {'scene': '🆕'}, {'scene': '🏚'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'alt'}, 'options': [{'scene': '🆕'}, {'scene': '🏚'}, {'scene': '🐘'}, {'scene': '🐜'}], 'answer': 1},
                {'type': 'build', 'scene': '📕', 'words': ['Das', 'Buch', 'ist', 'neu'], 'answer': 'Das Buch ist neu'},
                {'type': 'dictation', 'scene': '🏪', 'text': 'Der Laden ist groß'},
                {'type': 'cloze', 'scene': '📕', 'text': 'Das Buch ist neu', 'answer': 'neu'},
                {'type': 'speak', 'scene': '🏪', 'text': 'Der Laden ist groß', 'phonetic': 'deːɐ ˈlaː.dən ɪst ɡʁoːs'},
                {'type': 'match', 'pairs': [{'scene': '🆕', 'text': 'neu'}, {'scene': '🏚', 'text': 'alt'}, {'scene': '🐘', 'text': 'groß'}, {'scene': '🐜', 'text': 'klein'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u3-l4'),
            ('title', 'Zeit（时间）'),
            ('screens', [
                {'type': 'intro', 'scene': '📅', 'text': 'heute', 'phonetic': 'ˈhɔʏ.tə'},
                {'type': 'intro', 'scene': '📆', 'text': 'morgen', 'phonetic': 'ˈmɔʁ.ɡən'},
                {'type': 'intro', 'scene': '🔁', 'text': 'jeden Tag', 'phonetic': 'ˈjeː.dən taːk'},
                {'type': 'intro', 'scene': '⏰', 'text': 'jetzt', 'phonetic': 'jɛtst'},
                {'type': 'intro', 'scene': '🍵', 'text': 'Heute trinke ich Tee', 'phonetic': 'ˈhɔʏ.tə ˈtʁɪŋ.kə ɪç teː'},
                {'type': 'intro', 'scene': '🍞', 'text': 'Ich kaufe heute Brot', 'phonetic': 'ɪç ˈkaʊ.fə ˈhɔʏ.tə bʁoːt'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'heute'}, 'options': [{'scene': '📅'}, {'scene': '📆'}, {'scene': '🔁'}, {'scene': '⏰'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich kaufe heute Brot'}, 'options': [{'scene': '🍞'}, {'scene': '🍵'}, {'scene': '📅'}, {'scene': '📆'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'jetzt'}, 'options': [{'scene': '📅'}, {'scene': '📆'}, {'scene': '🔁'}, {'scene': '⏰'}], 'answer': 3},
                {'type': 'build', 'scene': '🍞', 'words': ['Ich', 'kaufe', 'heute', 'Brot'], 'answer': 'Ich kaufe heute Brot'},
                {'type': 'dictation', 'scene': '🍵', 'text': 'Heute trinke ich Tee'},
                {'type': 'cloze', 'scene': '🍞', 'text': 'Ich kaufe heute Brot', 'answer': 'heute'},
                {'type': 'speak', 'scene': '🍵', 'text': 'Heute trinke ich Tee', 'phonetic': 'ˈhɔʏ.tə ˈtʁɪŋ.kə ɪç teː'},
                {'type': 'match', 'pairs': [{'scene': '📅', 'text': 'heute'}, {'scene': '📆', 'text': 'morgen'}, {'scene': '🔁', 'text': 'jeden Tag'}, {'scene': '⏰', 'text': 'jetzt'}]},
            ]),
        ]),
    ]),
])

JA_STORIES = [
    OrderedDict([
        ('id', 'ja-s5'),
        ('title', 'わたしの友達'),
        ('scene', '🧑‍🤝‍🧑'),
        ('sentences', [
            {'text': '先生です。', 'scene': '👩‍🏫'},
            {'text': '友達が います。', 'scene': '🧑‍🤝‍🧑'},
            {'text': '新しい本。', 'scene': '📕'},
            {'text': '毎日 お茶を飲みます。', 'scene': '🍵'},
            {'text': '学校で 食べます。', 'scene': '🏫'},
        ]),
    ]),
    OrderedDict([
        ('id', 'ja-s6'),
        ('title', '駅で'),
        ('scene', '🚉'),
        ('sentences', [
            {'text': '駅で 買います。', 'scene': '🚉'},
            {'text': '大きい店。', 'scene': '🏪'},
            {'text': '今日は 魚を食べます。', 'scene': '🐟'},
            {'text': '古い。', 'scene': '🏚'},
            {'text': '毎日 お茶を飲みます。', 'scene': '🍵'},
        ]),
    ]),
]

DE_STORIES = [
    OrderedDict([
        ('id', 'de-s5'),
        ('title', 'Mein Freund'),
        ('scene', '🧑‍🤝‍🧑'),
        ('sentences', [
            {'text': 'Ich habe einen Freund.', 'scene': '🧑‍🤝‍🧑'},
            {'text': 'Der Lehrer trinkt Tee.', 'scene': '👩‍🏫'},
            {'text': 'Das Buch ist neu.', 'scene': '📕'},
            {'text': 'Ich kaufe heute Brot.', 'scene': '🍞'},
            {'text': 'Ich gehe zur Schule.', 'scene': '🏫'},
        ]),
    ]),
    OrderedDict([
        ('id', 'de-s6'),
        ('title', 'In der Stadt'),
        ('scene', '🏙'),
        ('sentences', [
            {'text': 'Der Laden ist groß.', 'scene': '🏪'},
            {'text': 'Ich arbeite im Büro.', 'scene': '🏢'},
            {'text': 'Heute trinke ich Tee.', 'scene': '🍵'},
            {'text': 'Das Haus ist alt.', 'scene': '🏠'},
            {'text': 'Ich habe einen Freund.', 'scene': '🧑‍🤝‍🧑'},
        ]),
    ]),
]

added_units = 0
added_stories = 0
for course in doc['courses']:
    if course['id'] == 'ja':
        unit, stories = JA_UNIT3, JA_STORIES
    elif course['id'] == 'de':
        unit, stories = DE_UNIT3, DE_STORIES
    else:
        continue

    if not any(u.get('id') == unit['id'] for u in course.get('units', [])):
        course['units'].append(unit)
        added_units += 1

    existing = {s.get('id') for s in course.get('stories', [])}
    for story in stories:
        if story['id'] not in existing:
            course['stories'].append(story)
            added_stories += 1

with open(PATH, 'w', encoding='utf-8') as f:
    json.dump(doc, f, ensure_ascii=False, indent=2)
    f.write('\n')
print(f'units added: {added_units}, stories added: {added_stories}')
