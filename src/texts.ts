/** The bar's texts in five languages (ASCII only: the bar's fonts have no accents). */
export const LANGS = ["en", "fr", "es", "de", "it"] as const;
export type Lang = (typeof LANGS)[number];

const T: Record<string, [string, string, string, string, string]> = {
  //            en                       fr                        es                       de                        it
  min: ["min", "min", "min", "Min", "min"],
  hurry: ["Hurry!", "Vite !", "Rapido!", "Schnell!", "Veloce!"],
  bravo: ["Bravo", "Bravo", "Bravo", "Super", "Bravo"],
  star1: ["star", "etoile", "estrella", "Stern", "stella"],
  stars: ["stars", "etoiles", "estrellas", "Sterne", "stelle"],
  next: ["Next", "Ensuite", "Luego", "Dann", "Poi"],
  last: ["Last one!", "Derniere !", "Ultima!", "Die letzte!", "Ultima!"],
  leave_at: ["Leave at", "Depart a", "Salida a las", "Los um", "Si parte alle"],
  bed_at: ["Lights out at", "Dodo a", "A dormir a las", "Licht aus um", "Nanna alle"],
  all_done: ["All done!", "Tout est fait !", "Todo hecho!", "Alles fertig!", "Tutto fatto!"],
  free: ["Free time", "Temps libre", "Tiempo libre", "Freizeit", "Tempo libero"],
  go: ["Time to go!", "C'est l'heure !", "A salir!", "Los geht's!", "Si parte!"],
  night: ["Good night!", "Bonne nuit !", "Buenas noches!", "Gute Nacht!", "Buonanotte!"],
  times_up: ["Time's up", "C'est l'heure", "Se acabo el tiempo", "Zeit ist um", "Tempo scaduto"],
  morning: ["Morning", "Matin", "Manana", "Morgen", "Mattina"],
  evening: ["Evening", "Soir", "Noche", "Abend", "Sera"],
  starts: ["starts at", "commence a", "empieza a las", "beginnt um", "inizia alle"],
  tomorrow: ["tomorrow", "demain", "manana", "morgen", "domani"],
  none: ["No routine set", "Aucune routine", "Sin rutina", "Keine Routine", "Nessuna routine"],
  none_hint: ["Set one up in the app's settings", "A regler dans les reglages", "Configurala en los ajustes", "In den Einstellungen anlegen", "Impostala nelle impostazioni"],
  back_again: ["BACK again: stop", "Encore BACK : arreter", "BACK otra vez: parar", "Nochmal BACK: Stopp", "Ancora BACK: stop"],
  start_now: ["START: begin now", "START : commencer", "START: empezar", "START: jetzt los", "START: inizia ora"],
  press_done: ["START when done", "START quand c'est fait", "START al terminar", "START wenn fertig", "START quando hai finito"],
  plan: ["The plan", "Le programme", "El plan", "Der Plan", "Il programma"],
  week: ["This week", "Cette semaine", "Esta semana", "Diese Woche", "Questa settimana"],
  today: ["today", "aujourd'hui", "hoy", "heute", "oggi"],
  skipped: ["skipped", "passee", "saltada", "ubersprungen", "saltata"],
  early: ["early", "d'avance", "antes", "zu fruh", "in anticipo"],
};

export function tr(key: string, lang: Lang): string {
  const row = T[key];
  if (!row) return key;
  return row[LANGS.indexOf(lang)] || row[0];
}

/** Two-letter weekday names, Sunday first. */
export const DAYS: Record<Lang, string[]> = {
  en: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"],
  fr: ["di", "lu", "ma", "me", "je", "ve", "sa"],
  es: ["do", "lu", "ma", "mi", "ju", "vi", "sa"],
  de: ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"],
  it: ["do", "lu", "ma", "me", "gi", "ve", "sa"],
};

/**
 * Common steps: the pictogram, the name in en, fr, es, de, it (ASCII), then extra words that point to the same
 * pictogram. A step written in English (or any of the five languages) shows in the bar's language; any other name
 * stays as typed, with the pictogram its words suggest, or a star.
 */
const STEPS: Array<[string, string, string, string, string, string, string[]]> = [
  ["wake", "Wake up", "Debout", "Levantarse", "Aufstehen", "Sveglia", ["wake", "reveil", "lever", "despert", "aufsteh", "svegli"]],
  ["breakfast", "Breakfast", "Petit-dejeuner", "Desayuno", "Fruhstuck", "Colazione", ["breakfast", "dejeuner", "desayun", "fruhstuck", "colazion", "eat", "manger", "comer", "essen", "mangiare", "snack", "gouter", "lunch"]],
  ["dinner", "Dinner", "Diner", "Cena", "Abendessen", "Cena", ["dinner", "diner", "supper", "souper", "cena", "abendessen"]],
  ["teeth", "Brush teeth", "Brosser les dents", "Lavarse los dientes", "Zahne putzen", "Lavare i denti", ["teeth", "tooth", "dent", "dient", "zahn", "zahne", "denti"]],
  ["dress", "Get dressed", "S'habiller", "Vestirse", "Anziehen", "Vestirsi", ["dress", "cloth", "habill", "vestir", "anzieh", "vesti"]],
  ["shoes", "Shoes and coat", "Chaussures et manteau", "Zapatos y abrigo", "Schuhe und Jacke", "Scarpe e giacca", ["shoe", "chaussure", "zapato", "schuh", "scarpe", "boots", "bottes"]],
  ["coat", "Coat", "Manteau", "Abrigo", "Jacke", "Giacca", ["coat", "jacket", "manteau", "veste", "blouson", "abrigo", "chaqueta", "jacke", "mantel", "giacca", "cappotto"]],
  ["bag", "School bag", "Cartable", "Mochila", "Schulranzen", "Zaino", ["bag", "cartable", "sac", "mochila", "ranzen", "tasche", "zaino", "cartella"]],
  ["hair", "Hair", "Cheveux", "Pelo", "Haare", "Capelli", ["hair", "comb", "cheveu", "coiff", "brush hair", "pelo", "peina", "haar", "kamm", "capell", "pettin"]],
  ["wash", "Wash", "Toilette", "Lavarse", "Waschen", "Lavarsi", ["wash", "face", "shower", "douche", "visage", "ducha", "lavar", "dusch", "wasch", "doccia", "lavars"]],
  ["toilet", "Toilet", "Pipi", "Ir al bano", "Klo", "Bagno", ["toilet", "potty", "pipi", "wc", "klo"]],
  ["bath", "Bath", "Bain", "Bano", "Baden", "Bagnetto", ["bath", "bain", "bano", "bagnet", "vasca"]],
  ["pyjamas", "Pyjamas", "Pyjama", "Pijama", "Schlafanzug", "Pigiama", ["pyjama", "pajama", "pijama", "schlafanzug", "pigiama", "nightie"]],
  ["story", "Story", "Histoire", "Cuento", "Geschichte", "Storia", ["story", "book", "read", "histoire", "livre", "lire", "lecture", "cuento", "libro", "leer", "geschicht", "buch", "lesen", "storia", "legg"]],
  ["bed", "Bed", "Au lit", "A la cama", "Ins Bett", "A letto", ["bed", "sleep", "lights", "dodo", "dormir", "cama", "bett", "schlaf", "letto", "dormi", "nanna"]],
  ["tidy", "Tidy up", "Ranger", "Recoger", "Aufraumen", "Riordinare", ["tidy", "toys", "rang", "jouet", "recog", "juguet", "aufraum", "spielzeug", "riordin", "giocattol"]],
  ["homework", "Homework", "Devoirs", "Deberes", "Hausaufgaben", "Compiti", ["homework", "devoir", "deberes", "tarea", "hausaufgab", "compiti", "school work"]],
  ["medicine", "Medicine", "Medicament", "Medicina", "Medizin", "Medicina", ["medicine", "vitamin", "medic", "sirop", "syrup", "pill", "jarabe", "tablet"]],
  ["water", "Drink water", "Boire de l'eau", "Beber agua", "Wasser trinken", "Bere acqua", ["water", "drink", "boire", "eau", "beber", "agua", "trink", "wasser", "bere", "acqua"]],
];
const fold = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/** A step's name in the bar's language and its pictogram: "Breakfast" -> "Petit-dejeuner" and a bowl. */
export function stepOf(name: string, lang: Lang): { name: string; icon: string } {
  const k = fold(name);
  // the whole name, in any of the five languages
  for (const row of STEPS) for (let i = 1; i <= 5; i++) if (fold(row[i] as string) === k) return { name: row[1 + LANGS.indexOf(lang)] as string, icon: row[0] };
  // otherwise a word in it (its start) chooses the pictogram, and the name stays as typed
  const plain = name.toLowerCase().replace(/[^a-z ]/g, " ");
  const tokens = plain.split(/\s+/).filter(Boolean);
  for (const row of STEPS) {
    for (const w of row[6] as string[]) {
      if (w.includes(" ") ? plain.includes(w) : tokens.some((x) => x.startsWith(w))) return { name, icon: row[0] };
    }
  }
  return { name, icon: "star" };
}
