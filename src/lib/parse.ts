// Turning a recipe's ingredient line into a shopping item ("200 g de farine T55" → farine T55, 200 g),
// and guessing which aisle a product goes in.

import type { Category, KnownItem } from "./api";

/** The same product however it's typed: "Œufs " and "oeufs" are one (the server uses the same rule). */
export const nameKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** A leading quantity: "2", "1,5", "1/2", "½", "1 ½", "2-3", "2 à 3". */
const QUANTITY = /^(?:\d+(?:[.,]\d+)?\s+[½¼¾⅓⅔⅛]|\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛])(?:\s*(?:-|–|à|to)\s*\d+(?:[.,]\d+)?)?/;

/** Units after the quantity, longest first ("c. à soupe" before "c"). */
const UNITS = [
  "cuillères? à soupe", "cuillères? à café", "cuillères? à thé", "c\\.? ?à\\.? ?s(?:oupe)?\\.?", "c\\.? ?à\\.? ?c(?:afé)?\\.?", "càs", "càc", "cs", "cc",
  "tablespoons?", "teaspoons?", "tbsp\\.?", "tsp\\.?", "cups?", "oz", "lbs?",
  "kg", "mg", "g", "grammes?", "kilos?", "litres?", "ml", "cl", "dl", "l",
  "pincées?", "poignées?", "sachets?", "boîtes?", "boites?", "bocaux", "bocal", "pots?", "briques?", "bouteilles?", "verres?", "tasses?",
  "tranches?", "gousses?", "bottes?", "brins?", "branches?", "feuilles?", "bouquets?", "morceaux", "morceau", "filets?", "pavés?", "barquettes?",
  "paquets?", "rouleaux", "rouleau", "pâtons?", "têtes?", "noix", "noisettes?", "zestes?", "traits?", "cubes?", "tablettes?", "carrés?", "pièces?", "pieces?",
  "cloves?", "slices?", "cans?", "pinch(?:es)?", "bunch(?:es)?",
];
const UNIT = new RegExp(`^(?:${UNITS.join("|")})(?=\\s|$|\\.|\\))`, "i");

/** "de ", "d'", "of " between the quantity and the product. */
const LINK = /^(?:de la |de l'|de l’|des |du |de |d'|d’|of )/i;

export interface Parsed {
  name: string;
  quantity: string;
  note: string;
}

const capitalize = (s: string) => (s ? s[0].toLocaleUpperCase() + s.slice(1) : s);

/**
 * "200 g de farine T55, tamisée" → { name: "Farine T55", quantity: "200 g", note: "tamisée" }.
 * "3 oeufs" → { name: "Oeufs", quantity: "3" }. "Sel, poivre" → { name: "Sel, poivre" }.
 */
export function parseLine(raw: string): Parsed {
  let line = raw
    .replace(/^[-•*·–\s]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  let quantity = "";
  const q = QUANTITY.exec(line);
  if (q) {
    quantity = q[0];
    line = line.slice(q[0].length).trim();
    const u = UNIT.exec(line);
    if (u) {
      quantity += ` ${u[0]}`;
      line = line.slice(u[0].length).trim();
    }
    line = line.replace(LINK, "").trim();
  } else {
    // "Une pincée de sel", "Un filet d'huile d'olive".
    const words = /^(?:un|une|a|an)\s+/i.exec(line);
    const u = words && UNIT.exec(line.slice(words[0].length));
    if (words && u) {
      quantity = `1 ${u[0]}`;
      line = line.slice(words[0].length + u[0].length).trim().replace(LINK, "").trim();
    }
  }
  // What comes after a comma, or in brackets, is how to prepare it: a note.
  let note = "";
  const paren = /\s*\(([^)]*)\)\s*/.exec(line);
  if (paren && paren.index > 0) {
    note = paren[1].trim();
    line = (line.slice(0, paren.index) + " " + line.slice(paren.index + paren[0].length)).trim();
  }
  const comma = line.indexOf(", ");
  if (comma > 0 && quantity) {
    note = [line.slice(comma + 2).trim(), note].filter(Boolean).join(" · ");
    line = line.slice(0, comma).trim();
  }
  return { name: capitalize(line || raw.trim()), quantity, note };
}

/** Two quantities of the same product, combined when they can be ("200 g" + "150 g" → "350 g"). */
export function addQuantities(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const num = (s: string) => {
    const m = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(s.trim());
    return m ? { n: Number(m[1].replace(",", ".")), unit: m[2].trim().toLowerCase() } : null;
  };
  const x = num(a);
  const y = num(b);
  if (x && y && x.unit === y.unit) {
    const sum = Math.round((x.n + y.n) * 100) / 100;
    return `${String(sum).replace(".", ",")}${x.unit ? ` ${x.unit}` : ""}`;
  }
  return `${a} + ${b}`;
}

// --- Aisles ---

/** Words that place a product, by built-in aisle key (see server/src/list.ts). French first, some English. */
const KEYWORDS: Record<string, string[]> = {
  produce: [
    "pomme", "poire", "banane", "orange", "citron", "clementine", "mandarine", "pamplemousse", "fraise", "framboise", "myrtille", "cerise", "abricot", "peche", "nectarine", "prune", "raisin", "kiwi", "ananas", "mangue", "melon", "pasteque", "grenade", "figue", "avocat", "fruit",
    "tomate", "carotte", "oignon", "echalote", "ail", "poireau", "courgette", "aubergine", "poivron", "piment", "concombre", "salade", "laitue", "roquette", "mache", "epinard", "chou", "brocoli", "celeri", "fenouil", "radis", "navet", "betterave", "potiron", "potimarron", "courge", "butternut",
    "patate", "pomme de terre", "pommes de terre", "champignon", "haricot vert", "haricots verts", "petits pois frais", "asperge", "artichaut", "endive", "legume", "gingembre", "persil", "coriandre", "basilic", "menthe", "ciboulette", "aneth", "estragon", "thym frais", "romarin frais", "citronnelle", "mais doux",
    "apple", "lemon", "lime", "onion", "garlic", "carrot", "potato", "spinach", "cabbage", "mushroom", "pepper bell", "zucchini", "parsley", "cilantro", "basil", "mint", "scallion", "leek",
  ],
  bakery: ["pain", "baguette", "brioche", "croissant", "pain de mie", "biscotte", "pita", "tortilla", "wrap", "bread", "bun", "viennoiserie", "chapelure"],
  meat: [
    "poulet", "dinde", "canard", "boeuf", "veau", "porc", "agneau", "lapin", "jambon", "lardon", "bacon", "saucisse", "chorizo", "merguez", "steak", "hache", "escalope", "roti", "cote", "filet mignon", "blanc de", "cuisse", "magret", "viande",
    "saumon", "thon frais", "cabillaud", "colin", "merlu", "truite", "dorade", "bar ", "sardine fraiche", "crevette", "moule", "saint jacques", "calamar", "poisson", "fruits de mer", "lieu",
    "chicken", "beef", "pork", "lamb", "ham", "sausage", "salmon", "shrimp", "fish",
  ],
  dairy: [
    "lait", "beurre", "creme", "yaourt", "yogourt", "fromage", "emmental", "gruyere", "comte", "parmesan", "mozzarella", "feta", "chevre", "ricotta", "mascarpone", "camembert", "brie", "roquefort", "cheddar", "burrata", "raclette", "reblochon",
    "oeuf", "oeufs", "skyr", "petit suisse", "fromage blanc", "faisselle", "margarine", "pate feuilletee", "pate brisee", "pate sablee", "pate a pizza", "gnocchi", "lait de coco frais",
    "milk", "butter", "cream", "cheese", "egg", "yogurt",
  ],
  savory: [
    "pate", "pates", "spaghetti", "penne", "tagliatelle", "fusilli", "lasagne", "riz", "semoule", "quinoa", "boulgour", "lentille", "pois chiche", "haricot rouge", "haricots blancs", "farine de mais",
    "conserve", "thon", "sardine", "maquereau", "tomate concassee", "tomates pelees", "coulis", "concentre de tomate", "sauce tomate", "bouillon", "cube", "fond de", "lait de coco", "olive", "cornichon", "capre",
    "chips", "biscuit apero", "cacahuete", "noix de cajou", "pistache", "soupe", "nouilles", "vermicelle", "puree", "pain de mie", "chapelure", "huile", "levure boulangere",
    "pasta", "rice", "noodle", "chickpea", "lentil", "beans", "stock", "broth", "oil", "flour",
  ],
  spices: [
    "sel", "poivre", "epice", "cumin", "curry", "paprika", "curcuma", "cannelle", "muscade", "piment d espelette", "herbes de provence", "thym", "laurier", "origan", "romarin", "safran", "gingembre moulu", "cardamome", "clou de girofle", "anis", "ras el hanout", "quatre epices",
    "moutarde", "ketchup", "mayonnaise", "vinaigre", "sauce soja", "sauce", "pesto", "harissa", "tabasco", "nuoc mam", "worcestershire", "vinaigrette",
    "salt", "spice", "mustard", "vinegar", "soy sauce", "cinnamon", "paprika",
  ],
  sweet: [
    "sucre", "cassonade", "vergeoise", "miel", "sirop d erable", "confiture", "pate a tartiner", "nutella", "chocolat", "cacao", "farine", "levure chimique", "maizena", "fecule", "amande", "noisette", "noix", "raisins secs", "fruits secs", "datte", "pruneau",
    "biscuit", "gateau", "cereale", "muesli", "flocons d avoine", "compote", "vanille", "extrait", "gelatine", "agar", "pepites", "praline", "bonbon", "caramel", "creme de marron", "lait concentre", "cafe", "the ", "tisane", "infusion",
    "sugar", "honey", "chocolate", "cocoa", "vanilla", "baking powder", "baking soda", "oats", "cereal", "coffee", "tea",
  ],
  frozen: ["surgele", "glace", "sorbet", "frites", "petits pois surgeles", "epinards hachés", "frozen", "ice cream"],
  drinks: ["eau", "jus", "soda", "coca", "limonade", "sirop", "biere", "vin", "cidre", "champagne", "rhum", "whisky", "vodka", "porto", "cognac", "calvados", "kirsch", "water", "juice", "beer", "wine"],
  hygiene: [
    "dentifrice", "brosse a dents", "shampoing", "shampooing", "apres shampoing", "gel douche", "savon", "deodorant", "rasoir", "mousse a raser", "coton", "coton tige", "creme hydratante", "creme solaire", "maquillage", "demaquillant",
    "serviette hygienique", "tampon", "protege slip", "couche", "lingette", "mouchoir", "papier toilette", "pansement", "fil dentaire", "bain de bouche", "lentilles de contact", "parfum",
    "toothpaste", "shampoo", "soap", "deodorant", "tissues", "toilet paper",
  ],
  cleaning: [
    "lessive", "adoucissant", "liquide vaisselle", "produit vaisselle", "pastille lave vaisselle", "tablette lave vaisselle", "sel lave vaisselle", "liquide de rincage", "javel", "vinaigre blanc", "bicarbonate", "nettoyant", "degraissant", "detartrant", "desinfectant",
    "eponge", "serpillere", "balai", "chiffon", "microfibre", "gants menage", "sac poubelle", "sacs poubelle", "essuie tout", "sopalin", "film alimentaire", "papier aluminium", "papier cuisson", "anticalcaire", "detachant", "wc", "canard wc", "pierre d argent",
    "detergent", "dish soap", "sponge", "trash bags", "bleach", "paper towel",
  ],
  home: ["ampoule", "pile", "piles", "bougie", "allumette", "briquet", "scotch", "colle", "ruban", "filtre a cafe", "capsule", "dosette", "sac congelation", "boite de conservation", "croquettes", "litiere", "patee", "battery", "light bulb"],
};

/** Matches whole words: "pain" in "pain de mie", not in "épinards". */
const wordIn = (text: string, word: string) => ` ${text} `.includes(` ${word.trim()} `) || ` ${text} `.includes(` ${word.trim()}s `);

/**
 * The aisle a product probably goes in: where the household put it before, otherwise the built-in
 * aisle whose words it contains (the longest match wins: "lait de coco" is not "lait").
 */
export function guessCategory(name: string, categories: Category[], known: Map<string, KnownItem>): string | null {
  const key = nameKey(name);
  if (!key) return null;
  const remembered = known.get(key);
  // (Put in "Other" before isn't a choice worth repeating: the guess below may know better.)
  if (remembered?.categoryId && categories.some((c) => c.id === remembered.categoryId)) return remembered.categoryId;
  // A singular/plural typed differently ("tomate" / "tomates").
  const alt = known.get(key.endsWith("s") ? key.slice(0, -1) : `${key}s`);
  if (alt?.categoryId && categories.some((c) => c.id === alt.categoryId)) return alt.categoryId;

  let best: { id: string; len: number } | null = null;
  for (const c of categories) {
    const words = c.key ? KEYWORDS[c.key] : undefined;
    for (const w of words ?? []) {
      const k = nameKey(w);
      if (k && wordIn(key, k) && (!best || k.length > best.len)) best = { id: c.id, len: k.length };
    }
    // Aisles you made yourself match on their own name ("Animalerie" for "animalerie …").
    const own = nameKey(c.name);
    if (!c.key && own && wordIn(key, own) && (!best || own.length > best.len)) best = { id: c.id, len: own.length };
  }
  return best?.id ?? null;
}
