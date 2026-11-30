#!/usr/bin/env python3
"""课程扩充：为日语/德语各新增「第二单元」（A1 递进）。

内容原则（与 tests/curriculum.test.js 强制校验一致）：
- 无母语翻译，只用图像/声音关联；
- 严格递进：新词必须先进 intro 页，再被 choice/build/dictation/cloze/speak/match/故事使用；
- 同一短语不得重复教授（intro 去重）；
- 日语含汉字的内容带振假名（kana / furigana），德语名词带性别色标（gender）。
脚本幂等：已存在同 id 的单元/故事时跳过。
"""
import json
import os
from collections import OrderedDict

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'content', 'courses.json')
doc = json.load(open(PATH, encoding='utf-8'), object_pairs_hook=OrderedDict)

JA_UNIT2 = OrderedDict([
    ('id', 'ja-u2'),
    ('title', '第二单元 · 吃与买'),
    ('lessons', [
        OrderedDict([
            ('id', 'ja-u2-l1'),
            ('title', '动作：吃、喝、买、做'),
            ('screens', [
                {'type': 'intro', 'scene': '🍽', 'text': '食べます', 'phonetic': 'ta-be-ma-su', 'kana': 'たべます'},
                {'type': 'intro', 'scene': '🥤', 'text': '飲みます', 'phonetic': 'no-mi-ma-su', 'kana': 'のみます'},
                {'type': 'intro', 'scene': '🛒', 'text': '買います', 'phonetic': 'ka-i-ma-su', 'kana': 'かいます'},
                {'type': 'intro', 'scene': '👨‍🍳', 'text': '作ります', 'phonetic': 'tsu-ku-ri-ma-su', 'kana': 'つくります'},
                {'type': 'intro', 'scene': '🍞', 'text': 'パンを食べます', 'phonetic': 'pan o ta-be-ma-su', 'kana': 'パンをたべます'},
                {'type': 'intro', 'scene': '📕', 'text': '本を買います', 'phonetic': 'hon o ka-i-ma-su', 'kana': 'ほんをかいます',
                 'furigana': [{'text': '本', 'kana': 'ほん'}, {'text': 'を'}, {'text': '買', 'kana': 'か'}, {'text': 'います'}]},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'パンを食べます'}, 'options': [{'scene': '🍞'}, {'scene': '📕'}, {'scene': '💧'}, {'scene': '🍎'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '本を買います'}, 'options': [{'scene': '🍞'}, {'scene': '📕'}, {'scene': '🥤'}, {'scene': '🐶'}], 'answer': 1},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '食べます'}, 'options': [{'scene': '🍽'}, {'scene': '🛒'}, {'scene': '👨‍🍳'}, {'scene': '🥤'}], 'answer': 0},
                {'type': 'build', 'scene': '🍞', 'words': ['パン', 'を', '食べます'], 'answer': 'パンを食べます'},
                {'type': 'dictation', 'scene': '🍞', 'text': 'パンを食べます', 'kana': 'パンをたべます'},
                {'type': 'cloze', 'scene': '📕', 'text': '本を買います', 'answer': '買います', 'kana': 'ほんをかいます'},
                {'type': 'speak', 'scene': '🍽', 'text': '食べます', 'phonetic': 'ta-be-ma-su', 'kana': 'たべます'},
                {'type': 'match', 'pairs': [{'scene': '🍽', 'text': '食べます'}, {'scene': '🛒', 'text': '買います'}, {'scene': '🍞', 'text': 'パン'}, {'scene': '📕', 'text': '本'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u2-l2'),
            ('title', '食べ物（食物）'),
            ('screens', [
                {'type': 'intro', 'scene': '🍚', 'text': 'ごはん', 'phonetic': 'go-ha-n', 'kana': 'ごはん'},
                {'type': 'intro', 'scene': '🐟', 'text': '魚', 'phonetic': 'sa-ka-na', 'kana': 'さかな',
                 'furigana': [{'text': '魚', 'kana': 'さかな'}]},
                {'type': 'intro', 'scene': '🥩', 'text': '肉', 'phonetic': 'ni-ku', 'kana': 'にく',
                 'furigana': [{'text': '肉', 'kana': 'にく'}]},
                {'type': 'intro', 'scene': '🥚', 'text': '卵', 'phonetic': 'ta-ma-go', 'kana': 'たまご',
                 'furigana': [{'text': '卵', 'kana': 'たまご'}]},
                {'type': 'intro', 'scene': '🥬', 'text': '野菜', 'phonetic': 'ya-sa-i', 'kana': 'やさい',
                 'furigana': [{'text': '野', 'kana': 'や'}, {'text': '菜', 'kana': 'さい'}]},
                {'type': 'intro', 'scene': '🐟', 'text': '魚を食べます', 'phonetic': 'sakana o ta-be-ma-su', 'kana': 'さかなをたべます'},
                {'type': 'intro', 'scene': '🥚', 'text': '卵を食べます', 'phonetic': 'tamago o ta-be-ma-su', 'kana': 'たまごをたべます'},
                {'type': 'intro', 'scene': '🥬', 'text': '野菜を買います', 'phonetic': 'yasai o ka-i-ma-su', 'kana': 'やさいをかいます'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '魚'}, 'options': [{'scene': '🐟'}, {'scene': '🥩'}, {'scene': '🥚'}, {'scene': '🥬'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '卵を食べます'}, 'options': [{'scene': '🥚'}, {'scene': '🍚'}, {'scene': '🥬'}, {'scene': '🥩'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '野菜を買います'}, 'options': [{'scene': '🥬'}, {'scene': '🐟'}, {'scene': '🥚'}, {'scene': '🍚'}], 'answer': 0},
                {'type': 'build', 'scene': '🥬', 'words': ['野菜', 'を', '買います'], 'answer': '野菜を買います'},
                {'type': 'dictation', 'scene': '🐟', 'text': '魚を食べます', 'kana': 'さかなをたべます'},
                {'type': 'cloze', 'scene': '🥚', 'text': '卵を食べます', 'answer': '卵', 'kana': 'たまごをたべます'},
                {'type': 'speak', 'scene': '🐟', 'text': '魚を食べます', 'phonetic': 'sakana o ta-be-ma-su', 'kana': 'さかなをたべます'},
                {'type': 'match', 'pairs': [{'scene': '🍚', 'text': 'ごはん'}, {'scene': '🐟', 'text': '魚'}, {'scene': '🥩', 'text': '肉'}, {'scene': '🥬', 'text': '野菜'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u2-l3'),
            ('title', '飲み物（饮品）'),
            ('screens', [
                {'type': 'intro', 'scene': '🍵', 'text': 'お茶', 'phonetic': 'o-cha', 'kana': 'おちゃ'},
                {'type': 'intro', 'scene': '🥛', 'text': '牛乳', 'phonetic': 'gyu-u-nyu-u', 'kana': 'ぎゅうにゅう',
                 'furigana': [{'text': '牛', 'kana': 'ぎゅう'}, {'text': '乳', 'kana': 'にゅう'}]},
                {'type': 'intro', 'scene': '🧃', 'text': 'ジュース', 'phonetic': 'ju-u-su'},
                {'type': 'intro', 'scene': '☕', 'text': 'コーヒー', 'phonetic': 'ko-o-hi-i'},
                {'type': 'intro', 'scene': '🍵', 'text': 'お茶を飲みます', 'phonetic': 'ocha o no-mi-ma-su', 'kana': 'おちゃをのみます'},
                {'type': 'intro', 'scene': '☕', 'text': 'コーヒーを飲みます', 'phonetic': 'koohii o no-mi-ma-su', 'kana': 'コーヒーをのみます'},
                {'type': 'intro', 'scene': '🥛', 'text': '牛乳を買います', 'phonetic': 'gyuunyuu o ka-i-ma-su', 'kana': 'ぎゅうにゅうをかいます'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'お茶'}, 'options': [{'scene': '🍵'}, {'scene': '🥛'}, {'scene': '🧃'}, {'scene': '☕'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'コーヒーを飲みます'}, 'options': [{'scene': '☕'}, {'scene': '🍵'}, {'scene': '🥛'}, {'scene': '🧃'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '牛乳を買います'}, 'options': [{'scene': '🥛'}, {'scene': '🧃'}, {'scene': '☕'}, {'scene': '🍵'}], 'answer': 0},
                {'type': 'build', 'scene': '🍵', 'words': ['お茶', 'を', '飲みます'], 'answer': 'お茶を飲みます'},
                {'type': 'dictation', 'scene': '☕', 'text': 'コーヒーを飲みます', 'kana': 'コーヒーをのみます'},
                {'type': 'cloze', 'scene': '🥛', 'text': '牛乳を買います', 'answer': '牛乳', 'kana': 'ぎゅうにゅうをかいます'},
                {'type': 'speak', 'scene': '🍵', 'text': 'お茶を飲みます', 'phonetic': 'ocha o no-mi-ma-su', 'kana': 'おおちゃをのみます'},
                {'type': 'match', 'pairs': [{'scene': '🍵', 'text': 'お茶'}, {'scene': '🥛', 'text': '牛乳'}, {'scene': '🧃', 'text': 'ジュース'}, {'scene': '☕', 'text': 'コーヒー'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u2-l4'),
            ('title', '場所：餐馆与厨房'),
            ('screens', [
                {'type': 'intro', 'scene': '🍽', 'text': 'レストラン', 'phonetic': 're-su-to-ra-n'},
                {'type': 'intro', 'scene': '🏠', 'text': '台所', 'phonetic': 'da-i-do-ko-ro', 'kana': 'だいどころ',
                 'furigana': [{'text': '台', 'kana': 'だい'}, {'text': '所', 'kana': 'どころ'}]},
                {'type': 'intro', 'scene': '🏪', 'text': '店', 'phonetic': 'mi-se', 'kana': 'みせ',
                 'furigana': [{'text': '店', 'kana': 'みせ'}]},
                {'type': 'intro', 'scene': '🍽', 'text': 'レストランで 食べます', 'phonetic': 'resutoran de ta-be-ma-su', 'kana': 'レストランで たべます'},
                {'type': 'intro', 'scene': '🏠', 'text': '台所で 作ります', 'phonetic': 'daidokoro de tsu-ku-ri-ma-su', 'kana': 'だいどころで つくります'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'レストラン'}, 'options': [{'scene': '🍽'}, {'scene': '🏠'}, {'scene': '🏪'}, {'scene': '🍚'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '台所で 作ります'}, 'options': [{'scene': '🏠'}, {'scene': '🍽'}, {'scene': '🏪'}, {'scene': '🍞'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '店'}, 'options': [{'scene': '🍽'}, {'scene': '🏠'}, {'scene': '🏪'}, {'scene': '🥬'}], 'answer': 2},
                {'type': 'build', 'scene': '🍽', 'words': ['レストラン', 'で', '食べます'], 'answer': 'レストランで 食べます'},
                {'type': 'dictation', 'scene': '🍽', 'text': 'レストランで 食べます', 'kana': 'レストランで たべます'},
                {'type': 'cloze', 'scene': '🍽', 'text': 'レストランで 食べます', 'answer': '食べます', 'kana': 'レストランで たべます'},
                {'type': 'speak', 'scene': '🍽', 'text': 'レストランで 食べます', 'phonetic': 'resutoran de ta-be-ma-su', 'kana': 'レストランで たべます'},
                {'type': 'match', 'pairs': [{'scene': '🍽', 'text': 'レストラン'}, {'scene': '🏠', 'text': '台所'}, {'scene': '🏪', 'text': '店'}, {'scene': '🍚', 'text': 'ごはん'}]},
            ]),
        ]),
    ]),
])

DE_UNIT2 = OrderedDict([
    ('id', 'de-u2'),
    ('title', '第二单元 · 吃与买'),
    ('lessons', [
        OrderedDict([
            ('id', 'de-u2-l1'),
            ('title', 'Verben（动作）'),
            ('screens', [
                {'type': 'intro', 'scene': '🍞', 'text': 'Ich esse Brot', 'phonetic': 'ɪç ˈɛ.sə bʁoːt'},
                {'type': 'intro', 'scene': '📕', 'text': 'Ich kaufe ein Buch', 'phonetic': 'ɪç ˈkaʊ.fə aɪ̯n buːx'},
                {'type': 'intro', 'scene': '🥗', 'text': 'Salat', 'phonetic': 'zaˈlaː', 'gender': 'm'},
                {'type': 'intro', 'scene': '🍎', 'text': 'Ich esse einen Apfel', 'phonetic': 'ɪç ˈɛ.sə ˈaɪ.nən ˈa.pfəl'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Ich esse Brot'}, 'options': [{'scene': '🍞'}, {'scene': '📕'}, {'scene': '🥗'}, {'scene': '💧'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich kaufe ein Buch'}, 'options': [{'scene': '🍞'}, {'scene': '📕'}, {'scene': '🥗'}, {'scene': '🍎'}], 'answer': 1},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Salat'}, 'options': [{'scene': '🥗'}, {'scene': '🍞'}, {'scene': '📕'}, {'scene': '💧'}], 'answer': 0},
                {'type': 'build', 'scene': '🍞', 'words': ['Ich', 'esse', 'Brot'], 'answer': 'Ich esse Brot'},
                {'type': 'dictation', 'scene': '🍎', 'text': 'Ich esse einen Apfel'},
                {'type': 'cloze', 'scene': '📕', 'text': 'Ich kaufe ein Buch', 'answer': 'Buch', 'gender': 'n'},
                {'type': 'speak', 'scene': '🍞', 'text': 'Ich esse Brot', 'phonetic': 'ɪç ˈɛ.sə bʁoːt'},
                {'type': 'match', 'pairs': [{'scene': '🍞', 'text': 'Brot'}, {'scene': '📕', 'text': 'Buch'}, {'scene': '🥗', 'text': 'Salat'}, {'scene': '🍎', 'text': 'Apfel'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u2-l2'),
            ('title', 'Essen（食物）'),
            ('screens', [
                {'type': 'intro', 'scene': '🧀', 'text': 'Käse', 'phonetic': 'ˈkɛː.zə', 'gender': 'm'},
                {'type': 'intro', 'scene': '🌭', 'text': 'Wurst', 'phonetic': 'vʊʁst', 'gender': 'f'},
                {'type': 'intro', 'scene': '🥚', 'text': 'Ei', 'phonetic': 'aɪ̯', 'gender': 'n'},
                {'type': 'intro', 'scene': '🍲', 'text': 'Suppe', 'phonetic': 'ˈzʊ.pə', 'gender': 'f'},
                {'type': 'intro', 'scene': '🍚', 'text': 'Reis', 'phonetic': 'ʁaɪ̯s', 'gender': 'm'},
                {'type': 'intro', 'scene': '🧀', 'text': 'Ich esse Käse', 'phonetic': 'ɪç ˈɛ.sə ˈkɛː.zə'},
                {'type': 'intro', 'scene': '🥚', 'text': 'Ich esse ein Ei', 'phonetic': 'ɪç ˈɛ.sə aɪ̯n aɪ̯'},
                {'type': 'intro', 'scene': '🍲', 'text': 'Ich koche Suppe', 'phonetic': 'ɪç ˈkɔ.xə ˈzʊ.pə'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Käse'}, 'options': [{'scene': '🧀'}, {'scene': '🌭'}, {'scene': '🥚'}, {'scene': '🍲'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich esse ein Ei'}, 'options': [{'scene': '🥚'}, {'scene': '🧀'}, {'scene': '🍚'}, {'scene': '🌭'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Ich koche Suppe'}, 'options': [{'scene': '🍲'}, {'scene': '🧀'}, {'scene': '🥚'}, {'scene': '🍚'}], 'answer': 0},
                {'type': 'build', 'scene': '🧀', 'words': ['Ich', 'esse', 'Käse'], 'answer': 'Ich esse Käse'},
                {'type': 'dictation', 'scene': '🍲', 'text': 'Ich koche Suppe'},
                {'type': 'cloze', 'scene': '🥚', 'text': 'Ich esse ein Ei', 'answer': 'Ei', 'gender': 'n'},
                {'type': 'speak', 'scene': '🧀', 'text': 'Ich esse Käse', 'phonetic': 'ɪç ˈɛ.sə ˈkɛː.zə'},
                {'type': 'match', 'pairs': [{'scene': '🧀', 'text': 'Käse'}, {'scene': '🌭', 'text': 'Wurst'}, {'scene': '🥚', 'text': 'Ei'}, {'scene': '🍲', 'text': 'Suppe'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u2-l3'),
            ('title', 'Trinken（饮品）'),
            ('screens', [
                {'type': 'intro', 'scene': '🍵', 'text': 'Tee', 'phonetic': 'teː', 'gender': 'm'},
                {'type': 'intro', 'scene': '🥛', 'text': 'Milch', 'phonetic': 'mɪlç', 'gender': 'f'},
                {'type': 'intro', 'scene': '🧃', 'text': 'Saft', 'phonetic': 'zaft', 'gender': 'm'},
                {'type': 'intro', 'scene': '☕', 'text': 'Kaffee', 'phonetic': 'ˈka.feː', 'gender': 'm'},
                {'type': 'intro', 'scene': '🍵', 'text': 'Ich trinke Tee', 'phonetic': 'ɪç ˈtʁɪŋ.kə teː'},
                {'type': 'intro', 'scene': '🥛', 'text': 'Ich trinke Milch', 'phonetic': 'ɪç ˈtʁɪŋ.kə mɪlç'},
                {'type': 'intro', 'scene': '☕', 'text': 'Ich kaufe Kaffee', 'phonetic': 'ɪç ˈkaʊ.fə ˈka.feː'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Tee'}, 'options': [{'scene': '🍵'}, {'scene': '🥛'}, {'scene': '🧃'}, {'scene': '☕'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich trinke Milch'}, 'options': [{'scene': '🥛'}, {'scene': '🍵'}, {'scene': '🧃'}, {'scene': '☕'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Ich kaufe Kaffee'}, 'options': [{'scene': '☕'}, {'scene': '🍵'}, {'scene': '🥛'}, {'scene': '🧃'}], 'answer': 0},
                {'type': 'build', 'scene': '🍵', 'words': ['Ich', 'trinke', 'Tee'], 'answer': 'Ich trinke Tee'},
                {'type': 'dictation', 'scene': '🥛', 'text': 'Ich trinke Milch'},
                {'type': 'cloze', 'scene': '☕', 'text': 'Ich kaufe Kaffee', 'answer': 'Kaffee', 'gender': 'm'},
                {'type': 'speak', 'scene': '🍵', 'text': 'Ich trinke Tee', 'phonetic': 'ɪç ˈtʁɪŋ.kə teː'},
                {'type': 'match', 'pairs': [{'scene': '🍵', 'text': 'Tee'}, {'scene': '🥛', 'text': 'Milch'}, {'scene': '🧃', 'text': 'Saft'}, {'scene': '☕', 'text': 'Kaffee'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u2-l4'),
            ('title', 'Orte（地点）'),
            ('screens', [
                {'type': 'intro', 'scene': '🍽', 'text': 'Restaurant', 'phonetic': 'ʁɛs.toˈʁɑ̃', 'gender': 'n'},
                {'type': 'intro', 'scene': '🏠', 'text': 'Küche', 'phonetic': 'ˈkʏ.çə', 'gender': 'f'},
                {'type': 'intro', 'scene': '🏪', 'text': 'Laden', 'phonetic': 'ˈlaː.dən', 'gender': 'm'},
                {'type': 'intro', 'scene': '🍽', 'text': 'Ich esse im Restaurant', 'phonetic': 'ɪç ˈɛ.sə ɪm ʁɛs.toˈʁɑ̃'},
                {'type': 'intro', 'scene': '🏠', 'text': 'Ich koche in der Küche', 'phonetic': 'ɪç ˈkɔ.xə ɪn deːɐ ˈkʏ.çə'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Restaurant'}, 'options': [{'scene': '🍽'}, {'scene': '🏠'}, {'scene': '🏪'}, {'scene': '🧀'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich koche in der Küche'}, 'options': [{'scene': '🏠'}, {'scene': '🍽'}, {'scene': '🏪'}, {'scene': '🍞'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Laden'}, 'options': [{'scene': '🍽'}, {'scene': '🏠'}, {'scene': '🏪'}, {'scene': '🍵'}], 'answer': 2},
                {'type': 'build', 'scene': '🍽', 'words': ['Ich', 'esse', 'im', 'Restaurant'], 'answer': 'Ich esse im Restaurant'},
                {'type': 'dictation', 'scene': '🏠', 'text': 'Ich koche in der Küche'},
                {'type': 'cloze', 'scene': '🍽', 'text': 'Ich esse im Restaurant', 'answer': 'Restaurant', 'gender': 'n'},
                {'type': 'speak', 'scene': '🍽', 'text': 'Ich esse im Restaurant', 'phonetic': 'ɪç ˈɛ.sə ɪm ʁɛs.toˈʁɑ̃'},
                {'type': 'match', 'pairs': [{'scene': '🍽', 'text': 'Restaurant'}, {'scene': '🏠', 'text': 'Küche'}, {'scene': '🏪', 'text': 'Laden'}, {'scene': '🧀', 'text': 'Käse'}]},
            ]),
        ]),
    ]),
])

JA_STORIES = [
    OrderedDict([
        ('id', 'ja-s3'),
        ('title', 'ごはんの時間'),
        ('scene', '🍽'),
        ('sentences', [
            {'text': 'レストランで 食べます。', 'scene': '🍽'},
            {'text': '魚を食べます。', 'scene': '🐟'},
            {'text': 'お茶を飲みます。', 'scene': '🍵'},
            {'text': 'パンを食べます。', 'scene': '🍞'},
            {'text': '台所で 作ります。', 'scene': '🏠'},
        ]),
    ]),
    OrderedDict([
        ('id', 'ja-s4'),
        ('title', 'お店で'),
        ('scene', '🏪'),
        ('sentences', [
            {'text': '牛乳を買います。', 'scene': '🥛'},
            {'text': '卵を食べます。', 'scene': '🥚'},
            {'text': 'コーヒーを飲みます。', 'scene': '☕'},
            {'text': '野菜を買います。', 'scene': '🥬'},
            {'text': 'レストランで 食べます。', 'scene': '🍽'},
        ]),
    ]),
]

DE_STORIES = [
    OrderedDict([
        ('id', 'de-s3'),
        ('title', 'Ich habe Hunger'),
        ('scene', '🍽'),
        ('sentences', [
            {'text': 'Ich esse Brot.', 'scene': '🍞'},
            {'text': 'Ich esse Käse.', 'scene': '🧀'},
            {'text': 'Ich trinke Tee.', 'scene': '🍵'},
            {'text': 'Ich kaufe Kaffee.', 'scene': '☕'},
            {'text': 'Ich esse im Restaurant.', 'scene': '🍽'},
        ]),
    ]),
    OrderedDict([
        ('id', 'de-s4'),
        ('title', 'In der Küche'),
        ('scene', '🏠'),
        ('sentences', [
            {'text': 'Ich koche Suppe.', 'scene': '🍲'},
            {'text': 'Ich trinke Milch.', 'scene': '🥛'},
            {'text': 'Ich kaufe ein Buch.', 'scene': '📕'},
            {'text': 'Ich esse ein Ei.', 'scene': '🥚'},
            {'text': 'Ich koche in der Küche.', 'scene': '🏠'},
        ]),
    ]),
]

added_units = 0
added_stories = 0
for course in doc['courses']:
    if course['id'] == 'ja':
        unit, stories = JA_UNIT2, JA_STORIES
    elif course['id'] == 'de':
        unit, stories = DE_UNIT2, DE_STORIES
    else:
        continue

    if not any(u.get('id') == unit['id'] for u in course.get('units', [])):
        course['units'].append(unit)
        added_units += 1

    existing_story_ids = {s.get('id') for s in course.get('stories', [])}
    for story in stories:
        if story['id'] not in existing_story_ids:
            course['stories'].append(story)
            added_stories += 1

with open(PATH, 'w', encoding='utf-8') as f:
    json.dump(doc, f, ensure_ascii=False, indent=2)
    f.write('\n')
print(f'units added: {added_units}, stories added: {added_stories}')
