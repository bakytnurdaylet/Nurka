// zvuk.mjs: свести звук мультика в public/zvuk.mp3 (его играет сцена).
// Запуск: node zvuk.mjs [громкость музыки, по умолчанию 0.18]
// Берёт public/golos.mp3 (сдвигает на 0,1 с, как стоит голос в ролике) и, если есть, public/muzyka.mp3
// (музыка тихо под голосом, обрезается по голосу плюс 1,5 с). Громкость выравнивается под YouTube (-14 LUFS).
// ffmpeg ставить не нужно: он уже есть внутри Remotion (npx remotion ffmpeg).
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const vol = process.argv[2] || "0.18";
if (!existsSync("public/golos.mp3")) {
  console.log("Нет public/golos.mp3: сначала озвучка, node --env-file=.env golos.mjs");
  process.exit(1);
}
const music = existsSync("public/muzyka.mp3");
const args = ["remotion", "ffmpeg", "-y", "-v", "error", "-i", "public/golos.mp3"];
let filter;
if (music) {
  args.push("-i", "public/muzyka.mp3");
  filter =
    "[0]adelay=100:all=1,apad=pad_dur=1.5[v];[1]volume=" + vol + "[m];" +
    "[v][m]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-2:LRA=11[out]";
} else {
  filter = "[0]adelay=100:all=1,apad=pad_dur=1.5,loudnorm=I=-14:TP=-2:LRA=11[out]";
}
args.push("-filter_complex", filter, "-map", "[out]", "-ar", "48000", "-b:a", "192k", "public/zvuk.mp3");
const r = spawnSync("npx", args, { stdio: "inherit" });
if (r.status !== 0) process.exit(r.status || 1);
console.log(music ? "Готово: public/zvuk.mp3 (голос и музыка)." : "Готово: public/zvuk.mp3 (только голос, музыки public/muzyka.mp3 нет).");
