#!/usr/bin/env python3
"""课程扩充：为日语/德语各新增「第四单元」（A1 → A2：天气/爱好/出行/计划）。

原则同前：无翻译沉浸、严格递进（新词先 intro 再使用）、
日语带振假名、德语名词带性别。脚本幂等。
"""
import json
import os
from collections import OrderedDict

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'content', 'courses.json')
doc = json.load(open(PATH, encoding='utf-8'), object_pairs_hook=OrderedDict)

JA_UNIT4 = OrderedDict([
    ('id', 'ja-u4'),
    ('title', '第四单元 · 生活与计划'),
    ('lessons', [
        OrderedDict([
            ('id', 'ja-u4-l1'),
            ('title', '天気（天气）'),
            ('screens', [
                {'type': 'intro', 'scene': '☀️', 'text': '天気', 'phonetic': 'te-n-ki', 'kana': 'てんき',
                 'furigana': [{'text': '天', 'kana': 'てん'}, {'text': '気', 'kana': 'き'}]},
                {'type': 'intro', 'scene': '🌧', 'text': '雨', 'phonetic': 'a-me', 'kana': 'あめ',
                 'furigana': [{'text': '雨', 'kana': 'あめ'}]},
                {'type': 'intro', 'scene': '❄️', 'text': '雪', 'phonetic': 'yu-ki', 'kana': 'ゆき',
                 'furigana': [{'text': '雪', 'kana': 'ゆき'}]},
                {'type': 'intro', 'scene': '🌬', 'text': '風', 'phonetic': 'ka-ze', 'kana': 'かぜ',
                 'furigana': [{'text': '風', 'kana': 'かぜ'}]},
                {'type': 'intro', 'scene': '🌧', 'text': '雨です', 'phonetic': 'ame desu', 'kana': 'あめです'},
                {'type': 'intro', 'scene': '❄️', 'text': '雪です', 'phonetic': 'yuki desu', 'kana': 'ゆきです'},
                {'type': 'intro', 'scene': '☀️', 'text': '天気が いいです', 'phonetic': 'tenki ga ii desu', 'kana': 'てんきが いいです'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '雨'}, 'options': [{'scene': '🌧'}, {'scene': '❄️'}, {'scene': '🌬'}, {'scene': '☀️'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '雪です'}, 'options': [{'scene': '❄️'}, {'scene': '🌧'}, {'scene': '☀️'}, {'scene': '🌬'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '天気'}, 'options': [{'scene': '☀️'}, {'scene': '🌧'}, {'scene': '❄️'}, {'scene': '🌬'}], 'answer': 0},
                {'type': 'build', 'scene': '☀️', 'words': ['天気', 'が', 'いいです'], 'answer': '天気が いいです'},
                {'type': 'dictation', 'scene': '🌧', 'text': '雨です', 'kana': 'あめです'},
                {'type': 'cloze', 'scene': '❄️', 'text': '雪です', 'answer': '雪', 'kana': 'ゆきです'},
                {'type': 'speak', 'scene': '☀️', 'text': '天気が いいです', 'phonetic': 'tenki ga ii desu', 'kana': 'てんきが いいです'},
                {'type': 'match', 'pairs': [{'scene': '☀️', 'text': '天気'}, {'scene': '🌧', 'text': '雨'}, {'scene': '❄️', 'text': '雪'}, {'scene': '🌬', 'text': '風'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u4-l2'),
            ('title', '趣味（爱好）'),
            ('screens', [
                {'type': 'intro', 'scene': '🎵', 'text': '音楽', 'phonetic': 'o-n-ga-ku', 'kana': 'おんがく',
                 'furigana': [{'text': '音', 'kana': 'おん'}, {'text': '楽', 'kana': 'がく'}]},
                {'type': 'intro', 'scene': '🎬', 'text': '映画', 'phonetic': 'e-i-ga', 'kana': 'えいが',
                 'furigana': [{'text': '映', 'kana': 'えい'}, {'text': '画', 'kana': 'が'}]},
                {'type': 'intro', 'scene': '📺', 'text': 'テレビ', 'phonetic': 'te-re-bi'},
                {'type': 'intro', 'scene': '📷', 'text': '写真', 'phonetic': 'sha-shi-n', 'kana': 'しゃしん',
                 'furigana': [{'text': '写', 'kana': 'しゃ'}, {'text': '真', 'kana': 'しん'}]},
                {'type': 'intro', 'scene': '🎵', 'text': '音楽を 聞きます', 'phonetic': 'ongaku o ki-ki-ma-su', 'kana': 'おんがくを ききます'},
                {'type': 'intro', 'scene': '🎬', 'text': '映画を 見ます', 'phonetic': 'eiga o mi-ma-su', 'kana': 'えいがを みます'},
                {'type': 'intro', 'scene': '📷', 'text': '写真を 撮ります', 'phonetic': 'shashin o to-ri-ma-su', 'kana': 'しゃしんを とります'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '音楽'}, 'options': [{'scene': '🎵'}, {'scene': '🎬'}, {'scene': '📺'}, {'scene': '📷'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '映画を 見ます'}, 'options': [{'scene': '🎬'}, {'scene': '🎵'}, {'scene': '📺'}, {'scene': '📷'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '写真'}, 'options': [{'scene': '🎵'}, {'scene': '🎬'}, {'scene': '📺'}, {'scene': '📷'}], 'answer': 3},
                {'type': 'build', 'scene': '🎵', 'words': ['音楽', 'を', '聞きます'], 'answer': '音楽を 聞きます'},
                {'type': 'dictation', 'scene': '🎬', 'text': '映画を 見ます', 'kana': 'えいがを みます'},
                {'type': 'cloze', 'scene': '📷', 'text': '写真を 撮ります', 'answer': '写真', 'kana': 'しゃしんを とります'},
                {'type': 'speak', 'scene': '🎵', 'text': '音楽を 聞きます', 'phonetic': 'ongaku o ki-ki-ma-su', 'kana': 'おんがくを ききます'},
                {'type': 'match', 'pairs': [{'scene': '🎵', 'text': '音楽'}, {'scene': '🎬', 'text': '映画'}, {'scene': '📺', 'text': 'テレビ'}, {'scene': '📷', 'text': '写真'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u4-l3'),
            ('title', '移動（出行）'),
            ('screens', [
                {'type': 'intro', 'scene': '🚗', 'text': '車', 'phonetic': 'ku-ru-ma', 'kana': 'くるま',
                 'furigana': [{'text': '車', 'kana': 'くるま'}]},
                {'type': 'intro', 'scene': '🚲', 'text': '自転車', 'phonetic': 'ji-te-n-sha', 'kana': 'じてんしゃ',
                 'furigana': [{'text': '自', 'kana': 'じ'}, {'text': '転', 'kana': 'てん'}, {'text': '車', 'kana': 'しゃ'}]},
                {'type': 'intro', 'scene': '✈️', 'text': '飛行機', 'phonetic': 'hi-ko-u-ki', 'kana': 'ひこうき',
                 'furigana': [{'text': '飛', 'kana': 'ひ'}, {'text': '行', 'kana': 'こう'}, {'text': '機', 'kana': 'き'}]},
                {'type': 'intro', 'scene': '🧭', 'text': '行きます', 'phonetic': 'i-ki-ma-su', 'kana': 'いきます'},
                {'type': 'intro', 'scene': '🚶', 'text': '歩きます', 'phonetic': 'a-ru-ki-ma-su', 'kana': 'あるきます'},
                {'type': 'intro', 'scene': '🚗', 'text': '車で 行きます', 'phonetic': 'kuruma de i-ki-ma-su', 'kana': 'くるまで いきます'},
                {'type': 'intro', 'scene': '🚲', 'text': '自転車で 行きます', 'phonetic': 'jitensha de i-ki-ma-su', 'kana': 'じてんしゃで いきます'},
                {'type': 'intro', 'scene': '✈️', 'text': '飛行機で 行きます', 'phonetic': 'hikouki de i-ki-ma-su', 'kana': 'ひこうきで いきます'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '車'}, 'options': [{'scene': '🚗'}, {'scene': '🚲'}, {'scene': '✈️'}, {'scene': '🚶'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '飛行機で 行きます'}, 'options': [{'scene': '✈️'}, {'scene': '🚗'}, {'scene': '🚲'}, {'scene': '🚶'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '歩きます'}, 'options': [{'scene': '🚶'}, {'scene': '🚗'}, {'scene': '🚲'}, {'scene': '✈️'}], 'answer': 0},
                {'type': 'build', 'scene': '🚗', 'words': ['車', 'で', '行きます'], 'answer': '車で 行きます'},
                {'type': 'dictation', 'scene': '🚲', 'text': '自転車で 行きます', 'kana': 'じてんしゃで いきます'},
                {'type': 'cloze', 'scene': '✈️', 'text': '飛行機で 行きます', 'answer': '飛行機', 'kana': 'ひこうきで いきます'},
                {'type': 'speak', 'scene': '🚗', 'text': '車で 行きます', 'phonetic': 'kuruma de i-ki-ma-su', 'kana': 'くるまで いきます'},
                {'type': 'match', 'pairs': [{'scene': '🚗', 'text': '車'}, {'scene': '🚲', 'text': '自転車'}, {'scene': '✈️', 'text': '飛行機'}, {'scene': '🚶', 'text': '歩きます'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'ja-u4-l4'),
            ('title', '計画（计划）'),
            ('screens', [
                {'type': 'intro', 'scene': '👫', 'text': '一緒に', 'phonetic': 'i-ssho-ni', 'kana': 'いっしょに'},
                {'type': 'intro', 'scene': '🗓', 'text': '週末', 'phonetic': 'shu-u-ma-tsu', 'kana': 'しゅうまつ',
                 'furigana': [{'text': '週', 'kana': 'しゅう'}, {'text': '末', 'kana': 'まつ'}]},
                {'type': 'intro', 'scene': '🚶', 'text': '行きましょう', 'phonetic': 'i-ki-ma-sho-u', 'kana': 'いきましょう'},
                {'type': 'intro', 'scene': '🍽', 'text': '食べましょう', 'phonetic': 'ta-be-ma-sho-u', 'kana': 'たべましょう'},
                {'type': 'intro', 'scene': '👫', 'text': '一緒に 行きます', 'phonetic': 'issho ni i-ki-ma-su', 'kana': 'いっしょに いきます'},
                {'type': 'intro', 'scene': '🗓', 'text': '週末 映画を 見ます', 'phonetic': 'shuumatsu eiga o mi-ma-su', 'kana': 'しゅうまつ えいがを みます'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '一緒に'}, 'options': [{'scene': '👫'}, {'scene': '🗓'}, {'scene': '🚶'}, {'scene': '🍽'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': '行きましょう'}, 'options': [{'scene': '🚶'}, {'scene': '🍽'}, {'scene': '👫'}, {'scene': '🗓'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': '週末'}, 'options': [{'scene': '👫'}, {'scene': '🗓'}, {'scene': '🚶'}, {'scene': '🍽'}], 'answer': 1},
                {'type': 'build', 'scene': '👫', 'words': ['一緒に', '行きます'], 'answer': '一緒に 行きます'},
                {'type': 'dictation', 'scene': '🗓', 'text': '週末 映画を 見ます', 'kana': 'しゅうまつ えいがを みます'},
                {'type': 'cloze', 'scene': '👫', 'text': '一緒に 行きます', 'answer': '一緒に', 'kana': 'いっしょに いきます'},
                {'type': 'speak', 'scene': '🚶', 'text': '行きましょう', 'phonetic': 'i-ki-ma-sho-u', 'kana': 'いきましょう'},
                {'type': 'match', 'pairs': [{'scene': '👫', 'text': '一緒に'}, {'scene': '🗓', 'text': '週末'}, {'scene': '🚶', 'text': '行きましょう'}, {'scene': '🍽', 'text': '食べましょう'}]},
            ]),
        ]),
    ]),
])

DE_UNIT4 = OrderedDict([
    ('id', 'de-u4'),
    ('title', '第四单元 · 生活与计划'),
    ('lessons', [
        OrderedDict([
            ('id', 'de-u4-l1'),
            ('title', 'Wetter（天气）'),
            ('screens', [
                {'type': 'intro', 'scene': '☀️', 'text': 'Wetter', 'phonetic': 'ˈvɛ.tɐ', 'gender': 'n'},
                {'type': 'intro', 'scene': '🌧', 'text': 'Regen', 'phonetic': 'ˈʁeː.ɡən', 'gender': 'm'},
                {'type': 'intro', 'scene': '❄️', 'text': 'Schnee', 'phonetic': 'ˈʃneː', 'gender': 'm'},
                {'type': 'intro', 'scene': '🌬', 'text': 'Wind', 'phonetic': 'vɪnt', 'gender': 'm'},
                {'type': 'intro', 'scene': '🌧', 'text': 'Es regnet', 'phonetic': 'ɛs ˈʁeːnət'},
                {'type': 'intro', 'scene': '❄️', 'text': 'Es schneit', 'phonetic': 'ɛs ˈʃnaɪ̯t'},
                {'type': 'intro', 'scene': '☀️', 'text': 'Das Wetter ist gut', 'phonetic': 'das ˈvɛ.tɐ ɪst ɡuːt'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Regen'}, 'options': [{'scene': '🌧'}, {'scene': '❄️'}, {'scene': '🌬'}, {'scene': '☀️'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Es schneit'}, 'options': [{'scene': '❄️'}, {'scene': '🌧'}, {'scene': '☀️'}, {'scene': '🌬'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Wetter'}, 'options': [{'scene': '☀️'}, {'scene': '🌧'}, {'scene': '❄️'}, {'scene': '🌬'}], 'answer': 0},
                {'type': 'build', 'scene': '☀️', 'words': ['Das', 'Wetter', 'ist', 'gut'], 'answer': 'Das Wetter ist gut'},
                {'type': 'dictation', 'scene': '🌧', 'text': 'Es regnet'},
                {'type': 'cloze', 'scene': '❄️', 'text': 'Es schneit', 'answer': 'schneit'},
                {'type': 'speak', 'scene': '☀️', 'text': 'Das Wetter ist gut', 'phonetic': 'das ˈvɛ.tɐ ɪst ɡuːt'},
                {'type': 'match', 'pairs': [{'scene': '☀️', 'text': 'Wetter'}, {'scene': '🌧', 'text': 'Regen'}, {'scene': '❄️', 'text': 'Schnee'}, {'scene': '🌬', 'text': 'Wind'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u4-l2'),
            ('title', 'Hobbys（爱好）'),
            ('screens', [
                {'type': 'intro', 'scene': '🎵', 'text': 'Musik', 'phonetic': 'muˈziːk', 'gender': 'f'},
                {'type': 'intro', 'scene': '🎬', 'text': 'Film', 'phonetic': 'fɪlm', 'gender': 'm'},
                {'type': 'intro', 'scene': '📺', 'text': 'Fernsehen', 'phonetic': 'ˈfɛʁn.zeː.ən', 'gender': 'n'},
                {'type': 'intro', 'scene': '📷', 'text': 'Foto', 'phonetic': 'ˈfoː.to', 'gender': 'n'},
                {'type': 'intro', 'scene': '🎵', 'text': 'Ich höre Musik', 'phonetic': 'ɪç ˈhøː.ʁə muˈziːk'},
                {'type': 'intro', 'scene': '🎬', 'text': 'Ich sehe einen Film', 'phonetic': 'ɪç ˈzeː.ə ˈaɪ.nən fɪlm'},
                {'type': 'intro', 'scene': '📷', 'text': 'Ich mache ein Foto', 'phonetic': 'ɪç ˈma.xə aɪ̯n ˈfoː.to'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Musik'}, 'options': [{'scene': '🎵'}, {'scene': '🎬'}, {'scene': '📺'}, {'scene': '📷'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich sehe einen Film'}, 'options': [{'scene': '🎬'}, {'scene': '🎵'}, {'scene': '📺'}, {'scene': '📷'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Foto'}, 'options': [{'scene': '🎵'}, {'scene': '🎬'}, {'scene': '📺'}, {'scene': '📷'}], 'answer': 3},
                {'type': 'build', 'scene': '🎵', 'words': ['Ich', 'höre', 'Musik'], 'answer': 'Ich höre Musik'},
                {'type': 'dictation', 'scene': '🎬', 'text': 'Ich sehe einen Film'},
                {'type': 'cloze', 'scene': '📷', 'text': 'Ich mache ein Foto', 'answer': 'Foto', 'gender': 'n'},
                {'type': 'speak', 'scene': '🎵', 'text': 'Ich höre Musik', 'phonetic': 'ɪç ˈhøː.ʁə muˈziːk'},
                {'type': 'match', 'pairs': [{'scene': '🎵', 'text': 'Musik'}, {'scene': '🎬', 'text': 'Film'}, {'scene': '📺', 'text': 'Fernsehen'}, {'scene': '📷', 'text': 'Foto'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u4-l3'),
            ('title', 'Verkehr（出行）'),
            ('screens', [
                {'type': 'intro', 'scene': '🚗', 'text': 'Auto', 'phonetic': 'ˈaʊ̯.to', 'gender': 'n'},
                {'type': 'intro', 'scene': '🚲', 'text': 'Fahrrad', 'phonetic': 'ˈfaːɐ.ʁaːt', 'gender': 'n'},
                {'type': 'intro', 'scene': '✈️', 'text': 'Flugzeug', 'phonetic': 'ˈfluːk.t͡sɔʏ̯k', 'gender': 'n'},
                {'type': 'intro', 'scene': '🚶', 'text': 'laufen', 'phonetic': 'ˈlaʊ̯.fən'},
                {'type': 'intro', 'scene': '🚗', 'text': 'Ich fahre Auto', 'phonetic': 'ɪç ˈfaː.ʁə ˈaʊ̯.to'},
                {'type': 'intro', 'scene': '🚲', 'text': 'Ich fahre Fahrrad', 'phonetic': 'ɪç ˈfaː.ʁə ˈfaːɐ.ʁaːt'},
                {'type': 'intro', 'scene': '🏫', 'text': 'Ich laufe zur Schule', 'phonetic': 'ɪç ˈlaʊ̯.fə t͡suːɐ ˈʃuː.lə'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Auto'}, 'options': [{'scene': '🚗'}, {'scene': '🚲'}, {'scene': '✈️'}, {'scene': '🚶'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich laufe zur Schule'}, 'options': [{'scene': '🏫'}, {'scene': '🚗'}, {'scene': '🚲'}, {'scene': '✈️'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Fahrrad'}, 'options': [{'scene': '🚗'}, {'scene': '🚲'}, {'scene': '✈️'}, {'scene': '🚶'}], 'answer': 1},
                {'type': 'build', 'scene': '🚗', 'words': ['Ich', 'fahre', 'Auto'], 'answer': 'Ich fahre Auto'},
                {'type': 'dictation', 'scene': '🏫', 'text': 'Ich laufe zur Schule'},
                {'type': 'cloze', 'scene': '🚲', 'text': 'Ich fahre Fahrrad', 'answer': 'Fahrrad', 'gender': 'n'},
                {'type': 'speak', 'scene': '🚗', 'text': 'Ich fahre Auto', 'phonetic': 'ɪç ˈfaː.ʁə ˈaʊ̯.to'},
                {'type': 'match', 'pairs': [{'scene': '🚗', 'text': 'Auto'}, {'scene': '🚲', 'text': 'Fahrrad'}, {'scene': '✈️', 'text': 'Flugzeug'}, {'scene': '🚶', 'text': 'laufen'}]},
            ]),
        ]),
        OrderedDict([
            ('id', 'de-u4-l4'),
            ('title', 'Pläne（计划）'),
            ('screens', [
                {'type': 'intro', 'scene': '👫', 'text': 'zusammen', 'phonetic': 't͡suˈzamən'},
                {'type': 'intro', 'scene': '🗓', 'text': 'Wochenende', 'phonetic': 'ˈvɔ.xən.ˌɛn.də', 'gender': 'n'},
                {'type': 'intro', 'scene': '🍵', 'text': 'Ich möchte Tee', 'phonetic': 'ɪç ˈmœç.tə teː'},
                {'type': 'intro', 'scene': '☕', 'text': 'Ich möchte Kaffee', 'phonetic': 'ɪç ˈmœç.tə ˈka.feː'},
                {'type': 'intro', 'scene': '🍵', 'text': 'Heute möchte ich Tee', 'phonetic': 'ˈhɔʏ.tə ˈmœç.tə ɪç teː'},
                {'type': 'intro', 'scene': '🍞', 'text': 'Am Wochenende kaufe ich Brot', 'phonetic': 'am ˈvɔ.xən.ˌɛn.də ˈkaʊ.fə ɪç bʁoːt'},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'zusammen'}, 'options': [{'scene': '👫'}, {'scene': '🗓'}, {'scene': '🍵'}, {'scene': '☕'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'audio', 'text': 'Ich möchte Kaffee'}, 'options': [{'scene': '☕'}, {'scene': '🍵'}, {'scene': '👫'}, {'scene': '🗓'}], 'answer': 0},
                {'type': 'choice', 'prompt': {'kind': 'text', 'text': 'Wochenende'}, 'options': [{'scene': '👫'}, {'scene': '🗓'}, {'scene': '🍵'}, {'scene': '☕'}], 'answer': 1},
                {'type': 'build', 'scene': '🍞', 'words': ['Am', 'Wochenende', 'kaufe', 'ich', 'Brot'], 'answer': 'Am Wochenende kaufe ich Brot'},
                {'type': 'dictation', 'scene': '🍵', 'text': 'Heute möchte ich Tee'},
                {'type': 'cloze', 'scene': '🍞', 'text': 'Am Wochenende kaufe ich Brot', 'answer': 'Wochenende', 'gender': 'n'},
                {'type': 'speak', 'scene': '🍵', 'text': 'Ich möchte Tee', 'phonetic': 'ɪç ˈmœç.tə teː'},
                {'type': 'match', 'pairs': [{'scene': '👫', 'text': 'zusammen'}, {'scene': '🗓', 'text': 'Wochenende'}, {'scene': '🍵', 'text': 'Tee'}, {'scene': '☕', 'text': 'Kaffee'}]},
            ]),
        ]),
    ]),
])

JA_STORIES = [
    OrderedDict([
        ('id', 'ja-s7'),
        ('title', '週末に'),
        ('scene', '🗓'),
        ('sentences', [
            {'text': '天気が いいです。', 'scene': '☀️'},
            {'text': '一緒に 行きます。', 'scene': '👫'},
            {'text': '映画を 見ます。', 'scene': '🎬'},
            {'text': '車で 行きます。', 'scene': '🚗'},
            {'text': '週末 映画を 見ます。', 'scene': '🗓'},
        ]),
    ]),
    OrderedDict([
        ('id', 'ja-s8'),
        ('title', '音楽と写真'),
        ('scene', '🎵'),
        ('sentences', [
            {'text': '音楽を 聞きます。', 'scene': '🎵'},
            {'text': '写真を 撮ります。', 'scene': '📷'},
            {'text': '飛行機で 行きます。', 'scene': '✈️'},
            {'text': '雨です。', 'scene': '🌧'},
            {'text': '一緒に 行きます。', 'scene': '👫'},
        ]),
    ]),
]

DE_STORIES = [
    OrderedDict([
        ('id', 'de-s7'),
        ('title', 'Am Wochenende'),
        ('scene', '🗓'),
        ('sentences', [
            {'text': 'Das Wetter ist gut.', 'scene': '☀️'},
            {'text': 'Ich höre Musik.', 'scene': '🎵'},
            {'text': 'Ich fahre Auto.', 'scene': '🚗'},
            {'text': 'Am Wochenende kaufe ich Brot.', 'scene': '🍞'},
            {'text': 'Ich möchte Tee.', 'scene': '🍵'},
        ]),
    ]),
    OrderedDict([
        ('id', 'de-s8'),
        ('title', 'Mein Hobby'),
        ('scene', '📷'),
        ('sentences', [
            {'text': 'Ich sehe einen Film.', 'scene': '🎬'},
            {'text': 'Ich mache ein Foto.', 'scene': '📷'},
            {'text': 'Heute möchte ich Tee.', 'scene': '🍵'},
            {'text': 'Es regnet.', 'scene': '🌧'},
            {'text': 'Ich laufe zur Schule.', 'scene': '🏫'},
        ]),
    ]),
]

added_units = 0
added_stories = 0
for course in doc['courses']:
    if course['id'] == 'ja':
        unit, stories = JA_UNIT4, JA_STORIES
    elif course['id'] == 'de':
        unit, stories = DE_UNIT4, DE_STORIES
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
