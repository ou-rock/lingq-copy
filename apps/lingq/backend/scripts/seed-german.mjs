/**
 * Seed ~500 common German words as "known" (level 4).
 * Covers A1-A2 Grundwortschatz: articles, pronouns, prepositions, high-frequency
 * nouns/verbs/adjectives that appear in every beginner text.
 *
 * Run: node scripts/seed-german.mjs
 */

import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { readerDbPath } from './db-path.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = readerDbPath();
const db = new Database(dbPath);

const WORDS = `
ich du er sie es wir ihr man mich dich sich uns euch ihm ihr ihm ihnen
mein dein sein ihr unser euer
der die das ein eine einer einem einen eines einer
und oder aber denn weil wenn als ob dass obwohl damit weder noch sondern
nicht kein keine keinen keinem keiner nichts
in an auf aus bei mit nach von zu für über unter vor hinter neben zwischen um durch gegen ohne
ja nein doch vielleicht
sein haben werden können müssen sollen wollen dürfen mögen lassen
machen tun gehen kommen sagen sehen wissen geben nehmen finden denken stehen lassen
heißen sprechen arbeiten lernen lesen schreiben spielen kaufen verkaufen bezahlen
kosten brauchen helfen zeigen bringen holen suchen fragen antworten erzählen
verstehen erklären meinen glauben hoffen wünschen lieben möchten
essen trinken kochen schlafen aufstehen aufwachen waschen anziehen
wohnen leben fahren fliegen laufen rennen schwimmen reisen besuchen
öffnen schließen anfangen beginnen aufhören enden warten treffen
gut schlecht schön groß klein lang kurz alt neu jung hoch tief schnell langsam
stark schwach leicht schwer laut leise hell dunkel warm kalt heiß
richtig falsch wichtig einfach schwierig möglich nötig fertig frei
lieb nett freundlich lustig traurig müde krank gesund
der Mann die Frau das Kind der Junge das Mädchen der Mensch die Leute die Familie
der Vater die Mutter der Bruder die Schwester der Sohn die Tochter die Eltern
der Freund die Freundin der Kollege die Kollegin der Chef der Arzt der Lehrer
das Haus die Wohnung das Zimmer die Küche das Bad die Tür das Fenster der Garten
die Stadt das Land die Straße der Platz der Weg die Brücke der Bahnhof der Flughafen
die Schule die Universität das Büro die Firma das Geschäft der Laden der Markt
das Restaurant das Café das Hotel das Krankenhaus die Bibliothek das Museum
der Tag die Nacht der Morgen der Abend die Woche der Monat das Jahr die Stunde die Minute
heute morgen gestern jetzt bald immer nie manchmal oft wieder schon noch
Montag Dienstag Mittwoch Donnerstag Freitag Samstag Sonntag
Januar Februar März April Mai Juni Juli August September Oktober November Dezember
Frühling Sommer Herbst Winter
das Essen das Trinken das Brot die Butter der Käse die Wurst das Fleisch der Fisch
das Gemüse das Obst der Apfel die Kartoffel der Reis die Nudel die Suppe der Salat
das Wasser der Saft die Milch der Kaffee der Tee das Bier der Wein
das Auto der Bus der Zug das Fahrrad das Flugzeug die Straßenbahn
die Arbeit der Beruf das Geld der Preis die Rechnung das Konto
das Buch die Zeitung der Brief der Computer das Handy das Telefon das Internet
die Sprache das Wort der Satz die Frage die Antwort die Geschichte
die Musik das Lied der Film das Spiel der Sport
das Wetter der Regen der Schnee der Wind die Sonne die Wolke
die Farbe rot blau grün gelb weiß schwarz braun grau
die Zahl eins zwei drei vier fünf sechs sieben acht neun zehn hundert tausend
links rechts oben unten vorne hinten hier dort drüben überall
viel wenig mehr weniger genug zu sehr ganz besonders ziemlich
erst dann danach vorher plötzlich endlich sofort trotzdem deshalb also
das Problem die Lösung die Idee der Plan die Möglichkeit die Chance
das Ziel der Anfang das Ende der Grund der Unterschied
die Gesundheit die Krankheit der Schmerz die Hilfe die Gefahr
das Glück die Freude die Angst die Sorge die Hoffnung
die Reise der Urlaub das Ticket die Karte der Koffer das Gepäck
zusammen allein gemeinsam gegenseitig einander
bitte danke Entschuldigung Verzeihung Tschüss Hallo Guten Morgen Guten Tag Guten Abend
`.trim().split(/\s+/).filter(Boolean);

const unique = [...new Set(WORDS)];
console.log(`准备导入 ${unique.length} 个德语常用词汇（level 4 = 已知）`);

const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
const insert = db.prepare(`
  INSERT INTO words (text, language, level, created_at, updated_at)
  VALUES (?, 'german', 4, ?, ?)
  ON CONFLICT(text, language) DO UPDATE SET
    level = CASE WHEN excluded.level > level THEN excluded.level ELSE level END,
    updated_at = excluded.updated_at
`);

const tx = db.transaction(() => {
  let inserted = 0, upgraded = 0;
  for (const word of unique) {
    const existing = db.prepare("SELECT level FROM words WHERE text = ? AND language = 'german'").get(word);
    insert.run(word, now, now);
    if (!existing) inserted++;
    else if (existing.level < 4) upgraded++;
  }
  return { inserted, upgraded };
});

const result = tx();
const total = db.prepare("SELECT COUNT(*) c FROM words WHERE language = 'german' AND level >= 3").get();
console.log(`完成：新增 ${result.inserted} 个，升级 ${result.upgraded} 个`);
console.log(`当前德语已掌握词汇（level >= 3）：${total.c} 个`);
