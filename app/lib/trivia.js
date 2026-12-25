// trivia.js — the Trivia! question bank: 100 German questions about the
// three subjects every german student gets in school (Geschichte,
// Biologie, Geografie), four answers each. Pure data plus the randomizer.
// c is the index of the correct answer. The original 50 stay at indexes
// 0-49 so saved "seen" progress from older games survives.
import { randomInt } from "node:crypto";

export const TRIVIA = [
  // ---- Geschichte (20) ----
  { cat: "Geschichte", q: "In welchem Jahr begann der Erste Weltkrieg?", a: ["1912", "1914", "1916", "1918"], c: 1 },
  { cat: "Geschichte", q: "In welchem Jahr endete der Erste Weltkrieg?", a: ["1913", "1915", "1917", "1918"], c: 3 },
  { cat: "Geschichte", q: "In welchem Jahr begann der Zweite Weltkrieg?", a: ["1938", "1939", "1940", "1941"], c: 1 },
  { cat: "Geschichte", q: "In welchem Jahr endete der Zweite Weltkrieg?", a: ["1944", "1945", "1946", "1947"], c: 1 },
  { cat: "Geschichte", q: "In welchem Jahr fiel die Berliner Mauer?", a: ["1989", "1991", "1993", "1995"], c: 0 },
  { cat: "Geschichte", q: "In welchem Jahr wurden Ost- und Westdeutschland wiedervereinigt?", a: ["1989", "1990", "1991", "1993"], c: 1 },
  { cat: "Geschichte", q: "In welchem Jahr begann die Französische Revolution?", a: ["1789", "1799", "1804", "1815"], c: 0 },
  { cat: "Geschichte", q: "Wer erfand in Europa den Buchdruck?", a: ["Johannes Gutenberg", "Leonardo da Vinci", "Nikolaus Kopernikus", "Martin Luther"], c: 0 },
  { cat: "Geschichte", q: "In welchem Jahr veröffentlichte Martin Luther seine 95 Thesen?", a: ["1507", "1517", "1527", "1537"], c: 1 },
  { cat: "Geschichte", q: "In welchem Jahr endete der Dreißigjährige Krieg?", a: ["1608", "1618", "1638", "1648"], c: 3 },
  { cat: "Geschichte", q: "In welchem Jahr wurde Napoleon bei Waterloo endgültig besiegt?", a: ["1799", "1804", "1812", "1815"], c: 3 },
  { cat: "Geschichte", q: "In welchem Jahr erreichte Kolumbus erstmals Amerika?", a: ["1492", "1498", "1502", "1519"], c: 0 },
  { cat: "Geschichte", q: "In welchem Jahr wurde Hitler Reichskanzler?", a: ["1930", "1933", "1935", "1937"], c: 1 },
  { cat: "Geschichte", q: "In welchem Jahr betrat erstmals ein Mensch den Mond?", a: ["1961", "1963", "1965", "1969"], c: 3 },
  { cat: "Geschichte", q: "Welcher Vertrag beendete den Ersten Weltkrieg?", a: ["Vertrag von Versailles", "Vertrag von Paris", "Vertrag von Wien", "Vertrag von Westfalen"], c: 0 },
  { cat: "Geschichte", q: "In welchem Jahr löste sich die Sowjetunion auf?", a: ["1989", "1990", "1991", "1992"], c: 2 },
  { cat: "Geschichte", q: "In welchem Jahr sank die Titanic?", a: ["1910", "1912", "1914", "1916"], c: 1 },
  { cat: "Geschichte", q: "Wer war der erste Bundeskanzler der Bundesrepublik Deutschland?", a: ["Konrad Adenauer", "Ludwig Erhard", "Willy Brandt", "Otto von Bismarck"], c: 0 },
  { cat: "Geschichte", q: "In welchem Jahr wurde das Deutsche Kaiserreich gegründet?", a: ["1848", "1866", "1871", "1888"], c: 2 },
  { cat: "Geschichte", q: "In welchem Jahr wurde die Weimarer Verfassung verabschiedet?", a: ["1918", "1919", "1923", "1933"], c: 1 },

  // ---- Biologie (15) ----
  { cat: "Biologie", q: "In welchem Zellorganell findet die Photosynthese statt?", a: ["Chloroplast", "Mitochondrium", "Ribosom", "Zellkern"], c: 0 },
  { cat: "Biologie", q: "Welches Zellorganell wird als Kraftwerk der Zelle bezeichnet?", a: ["Ribosom", "Zellkern", "Mitochondrium", "Vakuole"], c: 2 },
  { cat: "Biologie", q: "Wie viele verschiedene DNA-Basen gibt es?", a: ["2", "3", "4", "5"], c: 2 },
  { cat: "Biologie", q: "Mit welcher Base paart Adenin in der DNA immer?", a: ["Guanin", "Cytosin", "Thymin", "Adenin"], c: 2 },
  { cat: "Biologie", q: "Wie viele Knochen hat ein erwachsener Mensch?", a: ["186", "196", "206", "306"], c: 2 },
  { cat: "Biologie", q: "Was ist das größte Organ des menschlichen Körpers?", a: ["Die Haut", "Die Leber", "Die Lunge", "Das Gehirn"], c: 0 },
  { cat: "Biologie", q: "Welche Herzkammer pumpt das Blut in den Körper?", a: ["Rechter Vorhof", "Linker Vorhof", "Rechte Herzkammer", "Linke Herzkammer"], c: 3 },
  { cat: "Biologie", q: "Mit welchen Pflanzen entdeckte Gregor Mendel die Regeln der Vererbung?", a: ["Erbsen", "Tomaten", "Bohnen", "Sonnenblumen"], c: 0 },
  { cat: "Biologie", q: "Welches Gas geben Pflanzen bei der Photosynthese ab?", a: ["Kohlenstoffdioxid", "Stickstoff", "Sauerstoff", "Wasserstoff"], c: 2 },
  { cat: "Biologie", q: "Wie viele Kammern hat das menschliche Herz?", a: ["2", "3", "4", "6"], c: 2 },
  { cat: "Biologie", q: "Wie wird die grundlegende Einheit der Vererbung genannt?", a: ["Zelle", "Gen", "Protein", "Enzym"], c: 1 },
  { cat: "Biologie", q: "Was transportieren rote Blutkörperchen hauptsächlich?", a: ["Kohlenstoffdioxid", "Glukose", "Stickstoff", "Sauerstoff"], c: 3 },
  { cat: "Biologie", q: "Was ist die kleinste Einheit des Lebens?", a: ["Atom", "Molekül", "Zelle", "Gewebe"], c: 2 },
  { cat: "Biologie", q: "Wie viele Beine haben Insekten?", a: ["4", "6", "8", "10"], c: 1 },
  { cat: "Biologie", q: "Zu welchem Körpersystem gehören Luftröhre und Lunge?", a: ["Verdauungssystem", "Nervensystem", "Blutkreislauf", "Atmungssystem"], c: 3 },

  // ---- Geografie (15) ----
  { cat: "Geografie", q: "Was ist der höchste Berg Deutschlands?", a: ["Brocken", "Feldberg", "Watzmann", "Zugspitze"], c: 3 },
  { cat: "Geografie", q: "Welcher Fluss legt die längste Strecke innerhalb Deutschlands zurück?", a: ["Elbe", "Rhein", "Donau", "Weser"], c: 1 },
  { cat: "Geografie", q: "Was ist die Hauptstadt Australiens?", a: ["Sydney", "Melbourne", "Canberra", "Perth"], c: 2 },
  { cat: "Geografie", q: "Wie viele Länder grenzen an Deutschland?", a: ["9", "10", "11", "12"], c: 0 },
  { cat: "Geografie", q: "Welches ist das flächengrößte deutsche Bundesland?", a: ["Nordrhein-Westfalen", "Bayern", "Baden-Württemberg", "Niedersachsen"], c: 1 },
  { cat: "Geografie", q: "Welches ist das bevölkerungsreichste deutsche Bundesland?", a: ["Nordrhein-Westfalen", "Bayern", "Baden-Württemberg", "Berlin"], c: 0 },
  { cat: "Geografie", q: "Welcher Fluss fließt in der Berliner Mitte an der Museumsinsel vorbei?", a: ["Spree", "Elbe", "Havel", "Oder"], c: 0 },
  { cat: "Geografie", q: "Welches ist die größte heiße Wüste der Erde?", a: ["Gobi", "Kalahari", "Atacama", "Sahara"], c: 3 },
  { cat: "Geografie", q: "Welcher ist der größte Ozean der Erde?", a: ["Pazifik", "Atlantik", "Indischer Ozean", "Arktischer Ozean"], c: 0 },
  { cat: "Geografie", q: "Was ist die Hauptstadt Kanadas?", a: ["Toronto", "Vancouver", "Montreal", "Ottawa"], c: 3 },
  { cat: "Geografie", q: "Was ist die Hauptstadt des deutschen Bundeslandes Bayern?", a: ["Nürnberg", "Augsburg", "München", "Passau"], c: 2 },
  { cat: "Geografie", q: "In welchem Gebirge liegt der Mount Everest?", a: ["Alpen", "Anden", "Atlas", "Himalaya"], c: 3 },
  { cat: "Geografie", q: "Welches ist das flächengrößte Land der Erde?", a: ["Kanada", "China", "Vereinigte Staaten", "Russland"], c: 3 },
  { cat: "Geografie", q: "Welches Meer liegt im Nordwesten Deutschlands?", a: ["Ostsee", "Nordsee", "Schwarzes Meer", "Mittelmeer"], c: 1 },
  { cat: "Geografie", q: "Was ist die Hauptstadt der Vereinigten Staaten?", a: ["New York", "Los Angeles", "Chicago", "Washington, D.C."], c: 3 },

  // ---- Geschichte (20 weitere) ----
  { cat: "Geschichte", q: "Wer war der erste Präsident der Vereinigten Staaten?", a: ["George Washington", "Thomas Jefferson", "John Adams", "Benjamin Franklin"], c: 0 },
  { cat: "Geschichte", q: "In welchem Jahr wurde die amerikanische Unabhängigkeitserklärung verabschiedet?", a: ["1770", "1776", "1783", "1799"], c: 1 },
  { cat: "Geschichte", q: "Welche antike Zivilisation erbaute die Pyramiden von Gizeh?", a: ["Die alten Griechen", "Die alten Römer", "Die alten Ägypter", "Die Perser"], c: 2 },
  { cat: "Geschichte", q: "Wer war der erste römische Kaiser?", a: ["Julius Caesar", "Nero", "Trajan", "Augustus"], c: 3 },
  { cat: "Geschichte", q: "Welche Stadt wurde im Jahr 79 n. Chr. durch den Vesuv verschüttet?", a: ["Pompeji", "Athen", "Karthago", "Alexandria"], c: 0 },
  { cat: "Geschichte", q: "Wer führte die Sowjetunion während des Zweiten Weltkriegs?", a: ["Wladimir Lenin", "Josef Stalin", "Nikita Chruschtschow", "Leo Trotzki"], c: 1 },
  { cat: "Geschichte", q: "In welchem Jahr fand die Kubakrise statt?", a: ["1950", "1958", "1962", "1968"], c: 2 },
  { cat: "Geschichte", q: "Wer schrieb das Kommunistische Manifest zusammen mit Friedrich Engels?", a: ["Wladimir Lenin", "Mao Zedong", "Rosa Luxemburg", "Karl Marx"], c: 3 },
  { cat: "Geschichte", q: "Welches Reich wurde bis 1453 von Konstantinopel aus regiert?", a: ["Byzantinisches Reich", "Osmanisches Reich", "Römische Republik", "Persisches Reich"], c: 0 },
  { cat: "Geschichte", q: "Wer war die erste Frau, die einen Nobelpreis gewann?", a: ["Ada Lovelace", "Marie Curie", "Rosalind Franklin", "Florence Nightingale"], c: 1 },
  { cat: "Geschichte", q: "Wer führte Frankreich während der Schreckensherrschaft?", a: ["Napoleon Bonaparte", "Ludwig XVI.", "Maximilien Robespierre", "Charles de Gaulle"], c: 2 },
  { cat: "Geschichte", q: "Welcher Entdecker segelte als Erster von Europa nach Indien?", a: ["Christoph Kolumbus", "Ferdinand Magellan", "Marco Polo", "Vasco da Gama"], c: 3 },
  { cat: "Geschichte", q: "Wer war der erste Mensch im Weltraum?", a: ["Juri Gagarin", "Neil Armstrong", "Alan Shepard", "John Glenn"], c: 0 },
  { cat: "Geschichte", q: "Wer führte 1066 die normannische Eroberung Englands an?", a: ["Richard Löwenherz", "Wilhelm der Eroberer", "Karl der Große", "König Artus"], c: 1 },
  { cat: "Geschichte", q: "Welcher Krieg wurde zwischen den Nord- und Südstaaten der Vereinigten Staaten geführt?", a: ["Amerikanischer Unabhängigkeitskrieg", "Kalter Krieg", "Amerikanischer Bürgerkrieg", "Spanisch-Amerikanischer Krieg"], c: 2 },
  { cat: "Geschichte", q: "Welches Königreich führte 1871 die Vereinigung Deutschlands an?", a: ["Bayern", "Sachsen", "Hannover", "Preußen"], c: 3 },
  { cat: "Geschichte", q: "Wer war der erste Reichskanzler des Deutschen Kaiserreichs?", a: ["Otto von Bismarck", "Konrad Adenauer", "Helmut Kohl", "Friedrich Ebert"], c: 0 },
  { cat: "Geschichte", q: "Wessen Ermordung in Sarajevo im Jahr 1914 trug zum Ausbruch des Ersten Weltkriegs bei?", a: ["Kaiser Wilhelm II.", "Erzherzog Franz Ferdinand", "Zar Nikolaus II.", "Woodrow Wilson"], c: 1 },
  { cat: "Geschichte", q: "Welcher antike griechische Stadtstaat war für seine militärische Disziplin bekannt?", a: ["Athen", "Korinth", "Sparta", "Troja"], c: 2 },
  { cat: "Geschichte", q: "In welchem Jahrhundert begann die Renaissance in Italien?", a: ["12. Jahrhundert", "14. Jahrhundert", "16. Jahrhundert", "18. Jahrhundert"], c: 1 },

  // ---- Biologie (15 weitere) ----
  { cat: "Biologie", q: "Welches Molekül trägt in Zellen die Erbinformation?", a: ["DNA", "Glukose", "Hämoglobin", "Cholesterin"], c: 0 },
  { cat: "Biologie", q: "Welches Molekül dient Zellen als wichtigste Energiequelle?", a: ["DNA", "ATP", "Insulin", "Stärke"], c: 1 },
  { cat: "Biologie", q: "Welche Blutkörperchen bekämpfen hauptsächlich Infektionen?", a: ["Rote Blutkörperchen", "Blutplättchen", "Weiße Blutkörperchen", "Plasma"], c: 2 },
  { cat: "Biologie", q: "Wie heißt der Vorgang, bei dem Pflanzen Wasserdampf über die Blätter abgeben?", a: ["Photosynthese", "Zellatmung", "Verdauung", "Transpiration"], c: 3 },
  { cat: "Biologie", q: "Welcher Teil einer Pflanze nimmt Wasser und Mineralstoffe aus dem Boden auf?", a: ["Wurzeln", "Blätter", "Blüten", "Stängel"], c: 0 },
  { cat: "Biologie", q: "Welches Organ filtert Abfallstoffe aus dem Blut und bildet Urin?", a: ["Herz", "Niere", "Leber", "Lunge"], c: 1 },
  { cat: "Biologie", q: "Was ist der größte Teil des menschlichen Gehirns?", a: ["Kleinhirn", "Hirnstamm", "Großhirn", "Hypothalamus"], c: 2 },
  { cat: "Biologie", q: "Welche Art von Blutgefäßen transportiert Blut vom Herzen weg?", a: ["Venen", "Kapillaren", "Bronchien", "Arterien"], c: 3 },
  { cat: "Biologie", q: "Wie nennt man die wissenschaftliche Erforschung der Vererbung?", a: ["Genetik", "Ökologie", "Anatomie", "Botanik"], c: 0 },
  { cat: "Biologie", q: "Wie viele Chromosomenpaare hat eine typische menschliche Zelle?", a: ["21", "23", "24", "46"], c: 1 },
  { cat: "Biologie", q: "Welches Vitamin wird in der Haut bei Sonnenlicht gebildet?", a: ["Vitamin A", "Vitamin C", "Vitamin D", "Vitamin K"], c: 2 },
  { cat: "Biologie", q: "Welches Organ produziert Insulin?", a: ["Leber", "Niere", "Magen", "Bauchspeicheldrüse"], c: 3 },
  { cat: "Biologie", q: "Was sind die Bausteine von Proteinen?", a: ["Aminosäuren", "Fettsäuren", "Nukleotide", "Monosaccharide"], c: 0 },
  { cat: "Biologie", q: "Welche Struktur kontrolliert, was in eine Zelle hinein- und aus ihr hinausgelangt?", a: ["Zellwand", "Zellmembran", "Zellkern", "Ribosom"], c: 1 },
  { cat: "Biologie", q: "Welches dieser Tiere ist wechselwarm?", a: ["Delfin", "Pinguin", "Krokodil", "Fledermaus"], c: 2 },

  // ---- Geografie (15 weitere) ----
  { cat: "Geografie", q: "Auf welchem Kontinent liegt die Sahara?", a: ["Afrika", "Asien", "Australien", "Südamerika"], c: 0 },
  { cat: "Geografie", q: "Was ist die Hauptstadt Frankreichs?", a: ["Berlin", "Paris", "Rom", "Madrid"], c: 1 },
  { cat: "Geografie", q: "Welcher ist der längste Fluss Afrikas?", a: ["Kongo", "Niger", "Nil", "Sambesi"], c: 2 },
  { cat: "Geografie", q: "Welches Gebirge trennt Europa von Asien?", a: ["Alpen", "Anden", "Rocky Mountains", "Uralgebirge"], c: 3 },
  { cat: "Geografie", q: "Was ist die Hauptstadt Japans?", a: ["Tokio", "Osaka", "Kyoto", "Seoul"], c: 0 },
  { cat: "Geografie", q: "Welcher Ozean liegt zwischen Europa und Nordamerika?", a: ["Pazifik", "Atlantik", "Indischer Ozean", "Arktischer Ozean"], c: 1 },
  { cat: "Geografie", q: "Welches Land ist für seine Windmühlen und Tulpen berühmt?", a: ["Belgien", "Dänemark", "Niederlande", "Schweden"], c: 2 },
  { cat: "Geografie", q: "Was ist die größte Insel der Welt?", a: ["Australien", "Madagaskar", "Borneo", "Grönland"], c: 3 },
  { cat: "Geografie", q: "Welche Wüste ist der trockenste Ort der Erde?", a: ["Atacama", "Sahara", "Gobi", "Mojave"], c: 0 },
  { cat: "Geografie", q: "Welcher Fluss fließt durch Paris?", a: ["Themse", "Seine", "Rhein", "Donau"], c: 1 },
  { cat: "Geografie", q: "Welches Land liegt sowohl in Europa als auch in Asien?", a: ["Griechenland", "Ägypten", "Türkei", "Spanien"], c: 2 },
  { cat: "Geografie", q: "Was ist die Hauptstadt Italiens?", a: ["Mailand", "Venedig", "Neapel", "Rom"], c: 3 },
  { cat: "Geografie", q: "Was ist der höchste Berg Afrikas?", a: ["Kilimandscharo", "Mount Kenia", "Kamerunberg", "Atlas"], c: 0 },
  { cat: "Geografie", q: "Welches Meer liegt zwischen Europa und Afrika?", a: ["Rotes Meer", "Mittelmeer", "Karibisches Meer", "Ostsee"], c: 1 },
  { cat: "Geografie", q: "Welches Land teilt sich mit Spanien die Iberische Halbinsel?", a: ["Frankreich", "Italien", "Portugal", "Marokko"], c: 2 },
];

// a random unseen question index, or null when all are used
export function pickTrivia(asked) {
  const seen = new Set((asked || []).map(Number));
  const pool = [];
  for (let i = 0; i < TRIVIA.length; i++) if (!seen.has(i)) pool.push(i);
  if (!pool.length) return null;
  return pool[randomInt(pool.length)];
}

// fresh answer order every draw: the correct letter is never fixed to a question
export function shuffleAnswers(q) {
  const order = q.a.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
