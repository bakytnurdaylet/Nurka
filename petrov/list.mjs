// list.mjs: лист кадров для проверки. Снимает 12 кадров сцены через равные промежутки в out/list/.
// Запуск: node list.mjs [сколько кадров, по умолчанию 12] [масштаб, по умолчанию 0.35]
// Claude открывает картинки и проверяет каждую по пунктам книги правил (раздел «Проверка»).
import { readFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const n = +(process.argv[2] || 12);
const scale = process.argv[3] || "0.35";
const g = readFileSync("src/golos.ts", "utf8");
const end = +(g.match(/VOICE_END = ([\d.]+)/) || [0, 1200])[1];
const total = Math.ceil(end + 34); // как BASHNYA_DUR в сцене
mkdirSync("out/list", { recursive: true });
for (let i = 0; i < n; i++) {
  const f = Math.round(((i + 0.5) * total) / n);
  const name = `out/list/kadr-${String(f).padStart(4, "0")}.png`;
  const r = spawnSync("npx", ["remotion", "still", "src/index.ts", "Bashnya", name, "--gl=angle", `--frame=${f}`, `--scale=${scale}`, "--log=error"], { stdio: "inherit" });
  console.log(r.status === 0 ? `кадр ${f}: ${name}` : `кадр ${f}: не вышло`);
}
