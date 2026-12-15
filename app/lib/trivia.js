// trivia.js — the Trivia! question bank: 50 questions about the three
// subjects every german student gets in school (history, biology,
// geography), four answers each. Pure data, no logic beyond the picker.
// c is the index of the correct answer (spread evenly, no pattern).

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
  { cat: "history", q: "In which year did the Weimar Republic begin?", a: ["1918", "1919", "1923", "1933"], c: 1 },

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
  { cat: "geography", q: "Which is the longest river within Germany?", a: ["Elbe", "Rhine", "Danube", "Weser"], c: 1 },
  { cat: "geography", q: "What is the capital of Australia?", a: ["Sydney", "Melbourne", "Canberra", "Perth"], c: 2 },
  { cat: "geography", q: "How many countries border Germany?", a: ["9", "10", "11", "12"], c: 0 },
  { cat: "geography", q: "Which is the largest German state by area?", a: ["North Rhine-Westphalia", "Bavaria", "Baden-Wuerttemberg", "Lower Saxony"], c: 1 },
  { cat: "geography", q: "Which is the most populous German state?", a: ["North Rhine-Westphalia", "Bavaria", "Baden-Wuerttemberg", "Berlin"], c: 0 },
  { cat: "geography", q: "Which river flows through Berlin?", a: ["Spree", "Elbe", "Havel", "Oder"], c: 0 },
  { cat: "geography", q: "Which is the largest hot desert on Earth?", a: ["Gobi", "Kalahari", "Atacama", "Sahara"], c: 3 },
  { cat: "geography", q: "Which is the largest ocean on Earth?", a: ["Pacific", "Atlantic", "Indian", "Arctic"], c: 0 },
  { cat: "geography", q: "What is the capital of Canada?", a: ["Toronto", "Vancouver", "Montreal", "Ottawa"], c: 3 },
  { cat: "geography", q: "What is the capital of the German state of Bavaria?", a: ["Nuremberg", "Augsburg", "Munich", "Passau"], c: 2 },
  { cat: "geography", q: "In which mountain range is Mount Everest?", a: ["Alps", "Andes", "Atlas", "Himalayas"], c: 3 },
  { cat: "geography", q: "Which is the largest country by area?", a: ["Canada", "China", "United States", "Russia"], c: 3 },
  { cat: "geography", q: "Which sea lies to the northwest of Germany?", a: ["Baltic Sea", "North Sea", "Black Sea", "Mediterranean"], c: 1 },
  { cat: "geography", q: "What is the capital of the United States?", a: ["New York", "Los Angeles", "Chicago", "Washington, D.C."], c: 3 },
];

// a random index the player has not seen yet, or null when all are used
export function pickTrivia(asked) {
  const seen = new Set(asked || []);
  const pool = [];
  for (let i = 0; i < TRIVIA.length; i++) if (!seen.has(i)) pool.push(i);
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}
