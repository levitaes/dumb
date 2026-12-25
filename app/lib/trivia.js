// trivia.js — the Trivia! question bank: 100 questions about the three
// subjects every german student gets in school (history, biology,
// geography), four answers each. Pure data plus the randomizer.
// c is the index of the correct answer. The original 50 stay at indexes
// 0-49 so saved "seen" progress from older games survives.
import { randomInt } from "node:crypto";

export const TRIVIA = [
  // ---- history (20) ----
  { cat: "history", q: "In which year did World War I begin?", a: ["1912", "1914", "1916", "1918"], c: 1 },
  { cat: "history", q: "In which year did World War I end?", a: ["1913", "1915", "1917", "1918"], c: 3 },
  { cat: "history", q: "In which year did World War II begin?", a: ["1938", "1939", "1940", "1941"], c: 1 },
  { cat: "history", q: "In which year did World War II end?", a: ["1944", "1945", "1946", "1947"], c: 1 },
  { cat: "history", q: "In which year did the Berlin Wall fall?", a: ["1989", "1991", "1993", "1995"], c: 0 },
  { cat: "history", q: "In which year were East and West Germany reunified?", a: ["1989", "1990", "1991", "1993"], c: 1 },
  { cat: "history", q: "In which year did the French Revolution begin?", a: ["1789", "1799", "1804", "1815"], c: 0 },
  { cat: "history", q: "Who invented the printing press in Europe?", a: ["Johannes Gutenberg", "Leonardo da Vinci", "Nicolaus Copernicus", "Martin Luther"], c: 0 },
  { cat: "history", q: "In which year did Martin Luther publish his 95 theses?", a: ["1507", "1517", "1527", "1537"], c: 1 },
  { cat: "history", q: "In which year did the Thirty Years' War end?", a: ["1608", "1618", "1638", "1648"], c: 3 },
  { cat: "history", q: "In which year was Napoleon finally defeated at Waterloo?", a: ["1799", "1804", "1812", "1815"], c: 3 },
  { cat: "history", q: "In which year did Columbus first reach the Americas?", a: ["1492", "1498", "1502", "1519"], c: 0 },
  { cat: "history", q: "In which year did Hitler become Chancellor of Germany?", a: ["1930", "1933", "1935", "1937"], c: 1 },
  { cat: "history", q: "In which year did a human first walk on the moon?", a: ["1961", "1963", "1965", "1969"], c: 3 },
  { cat: "history", q: "Which treaty ended World War I?", a: ["Treaty of Versailles", "Treaty of Paris", "Treaty of Vienna", "Treaty of Westphalia"], c: 0 },
  { cat: "history", q: "In which year did the Soviet Union dissolve?", a: ["1989", "1990", "1991", "1992"], c: 2 },
  { cat: "history", q: "In which year did the Titanic sink?", a: ["1910", "1912", "1914", "1916"], c: 1 },
  { cat: "history", q: "Who was the first Chancellor of West Germany?", a: ["Konrad Adenauer", "Ludwig Erhard", "Willy Brandt", "Otto von Bismarck"], c: 0 },
  { cat: "history", q: "In which year was the German Empire founded?", a: ["1848", "1866", "1871", "1888"], c: 2 },
  { cat: "history", q: "In which year was the Weimar Constitution adopted?", a: ["1918", "1919", "1923", "1933"], c: 1 },

  // ---- biology (15) ----
  { cat: "biology", q: "In which organelle does photosynthesis take place?", a: ["Chloroplast", "Mitochondrion", "Ribosome", "Nucleus"], c: 0 },
  { cat: "biology", q: "Which organelle is called the powerhouse of the cell?", a: ["Ribosome", "Nucleus", "Mitochondrion", "Vacuole"], c: 2 },
  { cat: "biology", q: "How many different DNA bases are there?", a: ["2", "3", "4", "5"], c: 2 },
  { cat: "biology", q: "In DNA, adenine always pairs with which base?", a: ["Guanine", "Cytosine", "Thymine", "Adenine"], c: 2 },
  { cat: "biology", q: "How many bones does an adult human have?", a: ["186", "196", "206", "306"], c: 2 },
  { cat: "biology", q: "What is the largest organ of the human body?", a: ["The skin", "The liver", "The lungs", "The brain"], c: 0 },
  { cat: "biology", q: "Which chamber of the heart pumps blood into the body?", a: ["Right atrium", "Left atrium", "Right ventricle", "Left ventricle"], c: 3 },
  { cat: "biology", q: "Gregor Mendel discovered the rules of heredity using which plants?", a: ["Peas", "Tomatoes", "Beans", "Sunflowers"], c: 0 },
  { cat: "biology", q: "Which gas do plants release during photosynthesis?", a: ["Carbon dioxide", "Nitrogen", "Oxygen", "Hydrogen"], c: 2 },
  { cat: "biology", q: "How many chambers does the human heart have?", a: ["2", "3", "4", "6"], c: 2 },
  { cat: "biology", q: "What is the basic unit of heredity called?", a: ["Cell", "Gene", "Protein", "Enzyme"], c: 1 },
  { cat: "biology", q: "What do red blood cells mainly transport?", a: ["Carbon dioxide", "Glucose", "Nitrogen", "Oxygen"], c: 3 },
  { cat: "biology", q: "What is the smallest unit of life?", a: ["Atom", "Molecule", "Cell", "Tissue"], c: 2 },
  { cat: "biology", q: "How many legs do insects have?", a: ["4", "6", "8", "10"], c: 1 },
  { cat: "biology", q: "Which body system do the trachea and lungs belong to?", a: ["Digestive", "Nervous", "Circulatory", "Respiratory"], c: 3 },

  // ---- geography (15) ----
  { cat: "geography", q: "What is the highest mountain in Germany?", a: ["Brocken", "Feldberg", "Watzmann", "Zugspitze"], c: 3 },
  { cat: "geography", q: "Which river runs the longest distance inside Germany?", a: ["Elbe", "Rhine", "Danube", "Weser"], c: 1 },
  { cat: "geography", q: "What is the capital of Australia?", a: ["Sydney", "Melbourne", "Canberra", "Perth"], c: 2 },
  { cat: "geography", q: "How many countries border Germany?", a: ["9", "10", "11", "12"], c: 0 },
  { cat: "geography", q: "Which is the largest German state by area?", a: ["North Rhine-Westphalia", "Bavaria", "Baden-Wuerttemberg", "Lower Saxony"], c: 1 },
  { cat: "geography", q: "Which is the most populous German state?", a: ["North Rhine-Westphalia", "Bavaria", "Baden-Wuerttemberg", "Berlin"], c: 0 },
  { cat: "geography", q: "Which river flows through central Berlin past Museum Island?", a: ["Spree", "Elbe", "Havel", "Oder"], c: 0 },
  { cat: "geography", q: "Which is the largest hot desert on Earth?", a: ["Gobi", "Kalahari", "Atacama", "Sahara"], c: 3 },
  { cat: "geography", q: "Which is the largest ocean on Earth?", a: ["Pacific", "Atlantic", "Indian", "Arctic"], c: 0 },
  { cat: "geography", q: "What is the capital of Canada?", a: ["Toronto", "Vancouver", "Montreal", "Ottawa"], c: 3 },
  { cat: "geography", q: "What is the capital of the German state of Bavaria?", a: ["Nuremberg", "Augsburg", "Munich", "Passau"], c: 2 },
  { cat: "geography", q: "In which mountain range is Mount Everest?", a: ["Alps", "Andes", "Atlas", "Himalayas"], c: 3 },
  { cat: "geography", q: "Which is the largest country by area?", a: ["Canada", "China", "United States", "Russia"], c: 3 },
  { cat: "geography", q: "Which sea lies to the northwest of Germany?", a: ["Baltic Sea", "North Sea", "Black Sea", "Mediterranean"], c: 1 },
  { cat: "geography", q: "What is the capital of the United States?", a: ["New York", "Los Angeles", "Chicago", "Washington, D.C."], c: 3 },

  // ---- history (20 more) ----
  { cat: "history", q: "Who was the first President of the United States?", a: ["George Washington", "Thomas Jefferson", "John Adams", "Benjamin Franklin"], c: 0 },
  { cat: "history", q: "In which year was the American Declaration of Independence adopted?", a: ["1770", "1776", "1783", "1799"], c: 1 },
  { cat: "history", q: "Which ancient civilization built the pyramids of Giza?", a: ["Ancient Greeks", "Ancient Romans", "Ancient Egyptians", "Persians"], c: 2 },
  { cat: "history", q: "Who was the first Roman emperor?", a: ["Julius Caesar", "Nero", "Trajan", "Augustus"], c: 3 },
  { cat: "history", q: "Which city was buried by Mount Vesuvius in 79 AD?", a: ["Pompeii", "Athens", "Carthage", "Alexandria"], c: 0 },
  { cat: "history", q: "Who led the Soviet Union during World War II?", a: ["Vladimir Lenin", "Joseph Stalin", "Nikita Khrushchev", "Leon Trotsky"], c: 1 },
  { cat: "history", q: "In which year did the Cuban Missile Crisis take place?", a: ["1950", "1958", "1962", "1968"], c: 2 },
  { cat: "history", q: "Who wrote the Communist Manifesto with Friedrich Engels?", a: ["Vladimir Lenin", "Mao Zedong", "Rosa Luxemburg", "Karl Marx"], c: 3 },
  { cat: "history", q: "Which empire was ruled from Constantinople until 1453?", a: ["Byzantine Empire", "Ottoman Empire", "Roman Republic", "Persian Empire"], c: 0 },
  { cat: "history", q: "Who was the first woman to win a Nobel Prize?", a: ["Ada Lovelace", "Marie Curie", "Rosalind Franklin", "Florence Nightingale"], c: 1 },
  { cat: "history", q: "Who led France during the Reign of Terror?", a: ["Napoleon Bonaparte", "Louis XVI", "Maximilien Robespierre", "Charles de Gaulle"], c: 2 },
  { cat: "history", q: "Which explorer was the first to sail from Europe to India?", a: ["Christopher Columbus", "Ferdinand Magellan", "Marco Polo", "Vasco da Gama"], c: 3 },
  { cat: "history", q: "Who was the first human to travel into space?", a: ["Yuri Gagarin", "Neil Armstrong", "Alan Shepard", "John Glenn"], c: 0 },
  { cat: "history", q: "Who led the Norman conquest of England in 1066?", a: ["Richard the Lionheart", "William the Conqueror", "Charlemagne", "King Arthur"], c: 1 },
  { cat: "history", q: "Which war was fought between the northern and southern states of the United States?", a: ["War of Independence", "Cold War", "American Civil War", "Spanish-American War"], c: 2 },
  { cat: "history", q: "Which kingdom led the unification of Germany in 1871?", a: ["Bavaria", "Saxony", "Hanover", "Prussia"], c: 3 },
  { cat: "history", q: "Who was the first Chancellor of the German Empire?", a: ["Otto von Bismarck", "Konrad Adenauer", "Helmut Kohl", "Friedrich Ebert"], c: 0 },
  { cat: "history", q: "Whose assassination in Sarajevo in 1914 helped trigger World War I?", a: ["Kaiser Wilhelm II", "Archduke Franz Ferdinand", "Tsar Nicholas II", "Woodrow Wilson"], c: 1 },
  { cat: "history", q: "Which ancient Greek city-state was known for its military discipline?", a: ["Athens", "Corinth", "Sparta", "Troy"], c: 2 },
  { cat: "history", q: "In which century did the Renaissance begin in Italy?", a: ["12th century", "14th century", "16th century", "18th century"], c: 1 },

  // ---- biology (15 more) ----
  { cat: "biology", q: "Which molecule carries genetic information in cells?", a: ["DNA", "Glucose", "Hemoglobin", "Cholesterol"], c: 0 },
  { cat: "biology", q: "What is the main energy currency of cells?", a: ["DNA", "ATP", "Insulin", "Starch"], c: 1 },
  { cat: "biology", q: "Which blood cells mainly fight infections?", a: ["Red blood cells", "Platelets", "White blood cells", "Plasma"], c: 2 },
  { cat: "biology", q: "What is the process by which plants lose water vapor through leaves?", a: ["Photosynthesis", "Respiration", "Digestion", "Transpiration"], c: 3 },
  { cat: "biology", q: "Which part of a plant absorbs water and minerals from the soil?", a: ["Roots", "Leaves", "Flowers", "Stem"], c: 0 },
  { cat: "biology", q: "Which organ filters waste from the blood to make urine?", a: ["Heart", "Kidney", "Liver", "Lungs"], c: 1 },
  { cat: "biology", q: "What is the largest part of the human brain?", a: ["Cerebellum", "Brainstem", "Cerebrum", "Hypothalamus"], c: 2 },
  { cat: "biology", q: "Which type of blood vessel carries blood away from the heart?", a: ["Veins", "Capillaries", "Bronchi", "Arteries"], c: 3 },
  { cat: "biology", q: "What is the scientific study of heredity called?", a: ["Genetics", "Ecology", "Anatomy", "Botany"], c: 0 },
  { cat: "biology", q: "How many pairs of chromosomes does a typical human cell have?", a: ["21", "23", "24", "46"], c: 1 },
  { cat: "biology", q: "Which vitamin is produced in the skin when exposed to sunlight?", a: ["Vitamin A", "Vitamin C", "Vitamin D", "Vitamin K"], c: 2 },
  { cat: "biology", q: "Which organ produces insulin?", a: ["Liver", "Kidney", "Stomach", "Pancreas"], c: 3 },
  { cat: "biology", q: "What are the building blocks of proteins?", a: ["Amino acids", "Fatty acids", "Nucleotides", "Monosaccharides"], c: 0 },
  { cat: "biology", q: "Which structure controls what enters and leaves a cell?", a: ["Cell wall", "Cell membrane", "Nucleus", "Ribosome"], c: 1 },
  { cat: "biology", q: "Which of these animals is cold-blooded?", a: ["Dolphin", "Penguin", "Crocodile", "Bat"], c: 2 },

  // ---- geography (15 more) ----
  { cat: "geography", q: "On which continent is the Sahara Desert?", a: ["Africa", "Asia", "Australia", "South America"], c: 0 },
  { cat: "geography", q: "What is the capital of France?", a: ["Berlin", "Paris", "Rome", "Madrid"], c: 1 },
  { cat: "geography", q: "Which is the longest river in Africa?", a: ["Congo", "Niger", "Nile", "Zambezi"], c: 2 },
  { cat: "geography", q: "Which mountain range separates Europe from Asia?", a: ["Alps", "Andes", "Rockies", "Ural Mountains"], c: 3 },
  { cat: "geography", q: "What is the capital of Japan?", a: ["Tokyo", "Osaka", "Kyoto", "Seoul"], c: 0 },
  { cat: "geography", q: "Which ocean lies between Europe and North America?", a: ["Pacific Ocean", "Atlantic Ocean", "Indian Ocean", "Arctic Ocean"], c: 1 },
  { cat: "geography", q: "Which country is famous for its windmills and tulips?", a: ["Belgium", "Denmark", "Netherlands", "Sweden"], c: 2 },
  { cat: "geography", q: "What is the largest island in the world?", a: ["Australia", "Madagascar", "Borneo", "Greenland"], c: 3 },
  { cat: "geography", q: "Which desert is the driest place on Earth?", a: ["Atacama", "Sahara", "Gobi", "Mojave"], c: 0 },
  { cat: "geography", q: "Which river flows through Paris?", a: ["Thames", "Seine", "Rhine", "Danube"], c: 1 },
  { cat: "geography", q: "Which country is located in both Europe and Asia?", a: ["Greece", "Egypt", "Turkey", "Spain"], c: 2 },
  { cat: "geography", q: "What is the capital of Italy?", a: ["Milan", "Venice", "Naples", "Rome"], c: 3 },
  { cat: "geography", q: "What is the highest mountain in Africa?", a: ["Mount Kilimanjaro", "Mount Kenya", "Mount Cameroon", "Mount Atlas"], c: 0 },
  { cat: "geography", q: "Which sea lies between Europe and Africa?", a: ["Red Sea", "Mediterranean Sea", "Caribbean Sea", "Baltic Sea"], c: 1 },
  { cat: "geography", q: "Which country shares the Iberian Peninsula with Spain?", a: ["France", "Italy", "Portugal", "Morocco"], c: 2 },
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
