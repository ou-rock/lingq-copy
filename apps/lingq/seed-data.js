/**
 * Seed script - imports sample lessons for all 4 languages
 */

const BASE = 'http://localhost:3001/api/lessons';

const samples = [
  {
    language: 'cantonese',
    title: '粤语日常对话',
    text: '今日天气好好，我哋出去行下街啦。你食咗饭未呀？我想去茶餐厅食个菠萝油同饮杯奶茶。呢度嘅嘢食真系好正，下次再嚟。你住喺边度呀？我住喺旺角，搭地铁好方便。听日我要返工，今晚早啲瞓。'
  },
  {
    language: 'japanese',
    title: '逃げるは恥だが役に立つ #01',
    text: '今日風見さんちで大根と牛肉のスープ煮を作ったんですけど。失敗しちゃって失敗？ショウガの味が強くなりすぎて取り返しがつかなくて。禁じ手を使いました。それは何ですか？カレー粉です。何でもカレー味にすれば食べられますから。'
  },
  {
    language: 'german',
    title: 'Deutsche Alltagsgespräche',
    text: 'Guten Morgen! Wie geht es Ihnen heute? Ich möchte einen Kaffee bestellen, bitte. Das Wetter ist heute sehr schön, nicht wahr? Können Sie mir den Weg zum Bahnhof zeigen? Ich fahre morgen nach Berlin mit dem Zug. Vielen Dank für Ihre Hilfe. Auf Wiedersehen und einen schönen Tag noch!'
  },
  {
    language: 'italian',
    title: 'Conversazione quotidiana italiana',
    text: 'Buongiorno! Come stai oggi? Vorrei ordinare un caffè, per favore. Il tempo è molto bello oggi, non è vero? Mi può indicare la strada per la stazione? Domani vado a Roma in treno. Grazie mille per il suo aiuto. Arrivederci e buona giornata!'
  }
];

async function seed() {
  for (const sample of samples) {
    try {
      const res = await fetch(BASE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: 'txt', ...sample })
      });
      const data = await res.json();
      console.log(`✅ ${sample.language}: "${sample.title}" (ID: ${data.id})`);
    } catch (err) {
      console.error(`❌ ${sample.language}: ${err.message}`);
    }
  }
}

seed();
