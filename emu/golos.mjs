// golos.mjs: озвучка мультика в ElevenLabs с метками времени слов.
// Запуск: node --env-file=.env golos.mjs [tekst.txt]
// В .env одна строка: ELEVENLABS_API_KEY=ваш_ключ (ключ не печатается и никуда, кроме ElevenLabs, не уходит).
//
// Берёт текст (каждая строка файла это одна фраза, как в PHRASES сцены), озвучивает его одним дублем
// и пишет два файла:
//   public/golos.mp3  голос;
//   src/golos.ts      слова с временем в кадрах (30 кадров в секунду), по ним идут субтитры и рты героев.
// Голос в ролике стоит с 0,1 с (VOICE_OFFSET = 3 кадра), поэтому и в звуке его надо сдвинуть на 0,1 с.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

// Голос и модель. Голос из примера: рассказчик из библиотеки ElevenLabs. Свой голос: id из «My Voices».
const VOICE_ID = process.env.VOICE_ID || "txnCCHHGKmYIwrn7HfHQ";
const MODEL = process.env.MODEL_ID || "eleven_v4";
const FPS = 30;
const OFFSET = 3;

const KEY = process.env.ELEVENLABS_API_KEY;
if (!KEY) {
  console.log("Нет ключа ELEVENLABS_API_KEY: положите его в файл .env и запустите с --env-file=.env");
  process.exit(1);
}
const file = process.argv[2] || "tekst.txt";
const phrases = readFileSync(file, "utf8").split("\n").map((s) => s.trim()).filter(Boolean);
const text = phrases.join(" ");

const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}/with-timestamps?output_format=mp3_44100_192`, {
  method: "POST",
  headers: { "xi-api-key": KEY, "content-type": "application/json" },
  body: JSON.stringify({
    text,
    model_id: MODEL,
    language_code: "ru",
    voice_settings: { stability: 0.35, similarity_boost: 0.8, use_speaker_boost: true },
  }),
});
if (!r.ok) {
  console.log("ElevenLabs ответил ошибкой", r.status, (await r.text()).slice(0, 300));
  process.exit(1);
}
const j = await r.json();
mkdirSync("public", { recursive: true });
writeFileSync("public/golos.mp3", Buffer.from(j.audio_base64, "base64"));

// слова из меток букв: слово = буквы между пробелами; знак ударения из текста убираем
const a = j.alignment;
const words = [];
let cur = null;
a.characters.forEach((c, i) => {
  if (/\s/.test(c)) {
    if (cur) words.push(cur);
    cur = null;
    return;
  }
  if (!cur) cur = { t: "", s: a.character_start_times_seconds[i], e: a.character_end_times_seconds[i] };
  if (c !== "́") cur.t += c;
  if (/[\p{L}\p{N}]/u.test(c)) cur.e = a.character_end_times_seconds[i];
});
if (cur) words.push(cur);

const need = text.split(/\s+/).length;
if (words.length !== need) {
  console.log(`ВНИМАНИЕ: слов в метках ${words.length}, в тексте ${need}. Проверьте двойные пробелы и тире в тексте.`);
}
const fr = (sec) => (sec * FPS + OFFSET).toFixed(2);
const end = (words[words.length - 1].e * FPS + OFFSET).toFixed(2);
const out = [
  "// Слова голоса с настоящим временем в кадрах (30 к/с). Файл пишет golos.mjs, руками не править.",
  `export const VOICE_OFFSET = ${OFFSET};`,
  `export const VOICE_END = ${end};`,
  "export const WORDS: { t: string; s: number; e: number }[] = [",
  ...words.map((w) => `  { t: ${JSON.stringify(w.t)}, s: ${fr(w.s)}, e: ${fr(w.e)} },`),
  "];",
  "",
].join("\n");
writeFileSync("src/golos.ts", out);
const sec = words[words.length - 1].e;
console.log(`Готово: public/golos.mp3 и src/golos.ts. ${words.length} слов, ${sec.toFixed(1)} с, ${(words.length / sec).toFixed(2)} слова в секунду.`);
console.log("Фраз в тексте:", phrases.length, "(столько же должно быть в PHRASES сцены, слово в слово).");
