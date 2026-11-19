/**
 * Morpheme Lookup — Static morpheme decomposition table for German and Italian.
 * Used by the reading-aid-service to annotate morpheme boundaries on tokens.
 *
 * Key: baseForm (lowercase) of the word
 * Value: ordered array of morpheme substrings
 *
 * Initial version uses a curated static lookup. Can be extended with
 * dynamic morphological analysis in the future.
 */

/**
 * Returns a Map of word → morpheme decomposition for German and Italian.
 * Each entry maps a baseForm string to its ordered morpheme substrings.
 */
export function getMorphemeLookup(): Map<string, string[]> {
  const lookup = new Map<string, string[]>();

  // === German entries (~20 common compound/derived words) ===

  lookup.set('Wissenschaftler', ['Wissen', 'schaft', 'ler']);
  lookup.set('Forschungsergebnisse', ['Forsch', 'ung', 's', 'ergebnis', 'se']);
  lookup.set('unglaublich', ['un', 'glaub', 'lich']);
  lookup.set('Freundschaft', ['Freund', 'schaft']);
  lookup.set('Handschuh', ['Hand', 'schuh']);
  lookup.set('Geburtstag', ['Geburt', 's', 'tag']);
  lookup.set('Krankenhaus', ['Kranken', 'haus']);
  lookup.set('Ausbildung', ['Aus', 'bild', 'ung']);
  lookup.set('Kindergarten', ['Kinder', 'garten']);
  lookup.set('Lebensmittel', ['Leben', 's', 'mittel']);
  lookup.set('Zeitschrift', ['Zeit', 'schrift']);
  lookup.set('Fahrrad', ['Fahr', 'rad']);
  lookup.set('Flugzeug', ['Flug', 'zeug']);
  lookup.set('Entscheidung', ['Ent', 'scheid', 'ung']);
  lookup.set('Verständnis', ['Ver', 'ständ', 'nis']);
  lookup.set('Vorstellung', ['Vor', 'stell', 'ung']);
  lookup.set('Gesundheit', ['Gesund', 'heit']);
  lookup.set('Wörterbuch', ['Wörter', 'buch']);
  lookup.set('Arbeitgeber', ['Arbeit', 'geber']);
  lookup.set('Straßenbahn', ['Straßen', 'bahn']);
  lookup.set('Bahnhof', ['Bahn', 'hof']);
  lookup.set('Entschuldigung', ['Ent', 'schuld', 'ig', 'ung']);
  lookup.set('Wiedersehen', ['Wieder', 'sehen']);
  lookup.set('bestellen', ['be', 'stellen']);
  lookup.set('Handtuch', ['Hand', 'tuch']);
  lookup.set('Hauptbahnhof', ['Haupt', 'bahn', 'hof']);
  lookup.set('Wohnzimmer', ['Wohn', 'zimmer']);
  lookup.set('Schlafzimmer', ['Schlaf', 'zimmer']);
  lookup.set('Frühstück', ['Früh', 'stück']);
  lookup.set('Abendessen', ['Abend', 'essen']);
  lookup.set('Mittagessen', ['Mittag', 'essen']);
  lookup.set('Nachmittag', ['Nach', 'mittag']);
  lookup.set('Wochenende', ['Wochen', 'ende']);
  lookup.set('Geldautomat', ['Geld', 'automat']);
  lookup.set('Flughafen', ['Flug', 'hafen']);
  lookup.set('Bushaltestelle', ['Bus', 'halte', 'stelle']);
  lookup.set('Sehenswürdigkeit', ['Sehens', 'würdig', 'keit']);
  lookup.set('Verabredung', ['Ver', 'abred', 'ung']);
  lookup.set('Anmeldung', ['An', 'meld', 'ung']);
  lookup.set('Bestellung', ['Be', 'stell', 'ung']);
  lookup.set('Rechnung', ['Rech', 'nung']);
  lookup.set('Wohnung', ['Wohn', 'ung']);
  lookup.set('Zeitung', ['Zeit', 'ung']);
  lookup.set('Übung', ['Üb', 'ung']);
  lookup.set('Freundlich', ['Freund', 'lich']);
  lookup.set('möglich', ['mög', 'lich']);
  lookup.set('wirklich', ['wirk', 'lich']);
  lookup.set('natürlich', ['natür', 'lich']);
  lookup.set('glücklich', ['glück', 'lich']);
  lookup.set('schwierig', ['schwier', 'ig']);
  lookup.set('richtig', ['richt', 'ig']);
  lookup.set('wichtig', ['wicht', 'ig']);

  // === Italian entries (~10 common derived words) ===

  lookup.set('impossibile', ['im', 'possibil', 'e']);
  lookup.set('rivoluzionaria', ['ri', 'voluzion', 'aria']);
  lookup.set('comunicazione', ['comunic', 'azione']);
  lookup.set('responsabile', ['respons', 'abile']);
  lookup.set('incredibile', ['in', 'credibil', 'e']);
  lookup.set('organizzazione', ['organizz', 'azione']);
  lookup.set('internazionale', ['inter', 'nazional', 'e']);
  lookup.set('ragionamento', ['ragion', 'amento']);
  lookup.set('infelicemente', ['in', 'felice', 'mente']);
  lookup.set('sottovalutare', ['sotto', 'valut', 'are']);
  lookup.set('Buongiorno', ['Buon', 'giorno']);
  lookup.set('Buonasera', ['Buona', 'sera']);

  lookup.set('stazione', ['stazi', 'one']);
  lookup.set('conveniente', ['conveni', 'ente']);
  lookup.set('commissione', ['commissi', 'one']);
  lookup.set('commissioni', ['commissi', 'oni']);
  lookup.set('cassaforte', ['cassa', 'forte']);
  lookup.set('giapponesi', ['giappon', 'esi']);
  lookup.set('americani', ['american', 'i']);
  lookup.set('settimana', ['setti', 'mana']);
  lookup.set('prossima', ['prossim', 'a']);
  lookup.set('ringrazio', ['ringrazi', 'o']);
  lookup.set('giornata', ['giorn', 'ata']);
  lookup.set('lavoratore', ['lavor', 'atore']);
  lookup.set('nazionale', ['nazional', 'e']);
  lookup.set('personale', ['person', 'ale']);
  lookup.set('particolare', ['particol', 'are']);
  lookup.set('velocemente', ['veloce', 'mente']);
  lookup.set('facilmente', ['facil', 'mente']);
  lookup.set('probabilmente', ['probabil', 'mente']);
  lookup.set('finalmente', ['final', 'mente']);
  lookup.set('naturalmente', ['natural', 'mente']);

  return lookup;
}
