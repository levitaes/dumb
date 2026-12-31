// settings.js: persistent user configuration, kept in /data/settings.json
// so it survives container rebuilds. Deep-merged over defaults: a missing
// file or a missing key never crashes an app.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

const PATH = "/data/settings.json";

const DEFAULTS = {
  weather: {
    location_name: "Berlin",
    latitude: 52.52,
    longitude: 13.405,
    timezone: "Europe/Berlin",
    temperature_unit: "celsius",
  },
  boards: {
    instance: "https://redlib.hbubli.cc",
    subreddits: ["dumbphones", "selfhosted"],
    default_sort: "hot",
  },
  discord: {
    welcome: "This is a small server for chatting with me. I use a dumb phone. Press the button to open a private chat that only you and I can see.",
    button: "start chat",
    signup_name: "sign up for chat",
    category_name: "chats",
    chat_name: "chat {name}",
    first_message: "this is our private chat. write whenever you like.",
    nick: "", bio: "",
    signup_id: "", category_id: "", message_id: "",   // filled by set up server
  },
  mail: { limit: 40, cache_ttl: 600 },
  calendar: { cache_ttl: 600 },
  mistral: {
    api_key: "",
    model: "mistral-small-latest",
    // the system prompt: tells the ai about your situation before every
    // message. edit freely in settings > mistral.
    system:
      "You replace a search engine for someone on a 2008 dumbphone " +
      "(Opera Mini native v4.4.34891, 240x320px, slow t9 typing). " +
      "Answer in plain text, no markdown. Be extremely brief - under 80 " +
      "words when possible. Queries may be terse, misspelled or cryptic: " +
      "interpret them generously and answer the most likely intended " +
      "question. If truly ambiguous, pick the most common interpretation " +
      "and answer that.",
  },
  news: {
    // which country the NATION topic covers. the us edition is the only
    // one google serves on topic feeds, so germany and japan use the
    // search feed under the hood
    nation: "germany",
    topics: {
      business: false, entertainment: false, health: false,
      nation: true, science: false, sports: false,
      technology: true, world: true,
    },
  },
  maps: {
    country: "de",
    // named routes, one-tap gdir launches. example only, edit in settings
    routes: [
      { name: "Central Station", from: "Berlin Central Station", to: "Berlin Airport" },
    ],
    last_mode: "transit",
    // last-used advanced form values, applied as defaults next time
    flags: {
      rail: "no", train: "no", tram: "no", subway: "no", bus: "no",
      walking_substeps: "no", multiple_routes: "no",
    },
    places: [],   // saved places, grows automatically
  },
  games: {
    // which games show on /games, ticked in settings > games
    trivia: true, mathmind: true, blackjack: true,
  },
  apps: {
    disabled: [],
    order: ["Weather", "Notes", "Todo", "Maps", "Mail", "Calendar", "Boards", "Mistral", "News", "Surfer", "Games", "Settings"],
  },
  ui: {
    bg: "#000000", fg: "#e8e8e8", dim: "#6b6b6b", accent: "#af5f00", line: "#1c1c1c",
    font_size: 14, row_height: 36, home: "list",
  },
};

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const merge = (base, over) => {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    if (isObj(v) && isObj(base[k])) out[k] = merge(base[k], v);
    else out[k] = v;
  }
  return out;
};

let state = structuredClone(DEFAULTS);
try {
  if (existsSync(PATH)) state = merge(state, JSON.parse(readFileSync(PATH, "utf8")));
} catch (e) {
  console.log("settings: load failed, using defaults:", String(e));
}

function persist() {
  try {
    mkdirSync("/data", { recursive: true });
    writeFileSync(PATH, JSON.stringify(state, null, 2));
  } catch (e) {
    console.log("settings: save failed:", String(e));
  }
}

export const settings = {
  get(section) {
    return state[section] ?? {};
  },
  set(section, patch) {
    state[section] = merge(state[section] ?? {}, patch);
    persist();
    return state[section];
  },
  all() {
    return state;
  },
};
