// Scriptable: виджет «Расписание уроков» (medium).
// Слева: кабинет, номер и название текущего урока, кольцо с минутами до конца, «Далее».
// Справа: список уроков дня, текущий подсвечен красным.

// --- НАСТРОЙКИ ДИЗАЙНА ---
const THEME_MODE = "dark";       // "dark" | "light"
const THEME_COLOR = "red";       // red, pink, orange, cyan, blue, green, purple

// --- ЗВОНКИ: [начало, конец] ---
const BELLS = [
  ["08:00", "08:40"],
  ["08:45", "09:25"],
  ["09:30", "10:10"],
  ["10:25", "11:05"], // перемена 15 минут
  ["11:10", "11:50"],
  ["11:55", "12:35"],
  ["12:40", "13:20"],
  ["13:25", "14:05"],
];

// --- РАСПИСАНИЕ: день недели (1=Пн … 5=Пт) -> [[Название урока, кабинет], ...] ---
const SCHEDULE = {
  1: [["Шетел тілі", "11/12"], ["География", 14], ["Қазақ тілі", 8], ["Орыс тілі мен әдеб.", 13],
      ["Алгебра және анализ", 20], ["Дене шынықтыру", "спортзал"], ["Дене шынықтыру", "спортзал"], ["Сынып сағаты", 8]],
  2: [["Геометрия", 20], ["Информатика", "4а/5"], ["Шетел тілі", "11/12"], ["Химия", 18],
      ["БӘД", 8], ["Қазақстан тарихы", 10], ["Медицина негіздері", 17]],
  3: [["Орыс тілі мен әдеб.", 13], ["Алгебра және анализ", 20], ["Биология", 15], ["Қазақ әдебиеті", 8],
      ["Физика", 6], ["География", 14], ["Дүниежүзі тарихы", 10]],
  4: [["Химия", 18], ["Қазақ әдебиеті", 8], ["Физика", 6], ["Құқық негіздері", 10],
      ["Алгебра және анализ", 20], ["Шетел тілі", "11/12"], ["ФҚЕШ", 3], ["Заң мен Тәртіп", 10]],
  5: [["Алгебра және анализ", 20], ["Информатика", "4а/5"], ["Қазақстан тарихы", 10],
      ["Биология", 16], ["Дене шынықтыру", "спортзал"], ["Геометрия", 20]],
};
const DAY_NAMES = ["Жексенбі", "Дүйсенбі", "Сейсенбі", "Сәрсенбі", "Бейсенбі", "Жұма", "Сенбі"];

// --- ЦВЕТА ПОД ТЕМУ ---
const ACCENTS = {
  red: "#ff3b30", pink: "#ff2d55", orange: "#ff9500", cyan: "#32ade6",
  blue: "#0a84ff", green: "#30d158", purple: "#bf5af2",
};
const light = THEME_MODE === "light";
const BG_COLOR = new Color(light ? "#ffffff" : "#000000");
const TEXT_MAIN = light ? Color.black() : Color.white();
const TEXT_DIM = new Color(light ? "#8e8e93" : "#8e8e93");
const TEXT_PAST = new Color(light ? "#c7c7cc" : "#636366");
const RING_BG = new Color(light ? "#e5e5ea" : "#38383a");
const ACCENT = new Color(ACCENTS[THEME_COLOR] || ACCENTS.red);

// --- ЛОГИКА ---
const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const now = new Date();
const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
const day = now.getDay(); // 0=Вс
const lessons = SCHEDULE[day] || [];

// current: индекс идущего урока; next: индекс ближайшего будущего
let current = -1, next = -1;
lessons.forEach((_, i) => {
  const [s, e] = [toMin(BELLS[i][0]), toMin(BELLS[i][1])];
  if (nowMin >= s && nowMin < e) current = i;
  else if (nowMin < s && next === -1) next = i;
});
if (current !== -1 && current + 1 < lessons.length) next = current + 1;

// кольцо: минут до конца урока (или до начала следующего, если перемена)
let ringText = "–", progress = 0, title = "Нет уроков", label = "", room = "";
if (current !== -1) {
  const [s, e] = [toMin(BELLS[current][0]), toMin(BELLS[current][1])];
  ringText = String(Math.ceil(e - nowMin));
  progress = (nowMin - s) / (e - s);
  title = lessons[current][0]; room = lessons[current][1]; label = `УРОК ${current + 1}`;
} else if (next !== -1) {
  const s = toMin(BELLS[next][0]);
  ringText = String(Math.ceil(s - nowMin));
  progress = 0;
  title = "Перемена"; label = `ДО УРОКА ${next + 1}`;
} else if (lessons.length) {
  title = "Уроки кончились"; ringText = "✓";
}

function drawRing(size, pct, text) {
  const ctx = new DrawContext();
  ctx.size = new Size(size, size);
  ctx.opaque = false; ctx.respectScreenScale = true;
  const c = size / 2, r = size / 2 - 6;
  ctx.setLineWidth(6);
  ctx.setStrokeColor(RING_BG);
  const bg = new Path(); bg.addEllipse(new Rect(6, 6, size - 12, size - 12));
  ctx.addPath(bg); ctx.strokePath();
  ctx.setStrokeColor(ACCENT);
  const steps = Math.round(60 * Math.min(Math.max(pct, 0), 1));
  if (steps > 0) {
    const arc = new Path();
    for (let i = 0; i <= steps; i++) {
      const a = -Math.PI / 2 + (i / 60) * 2 * Math.PI;
      const p = new Point(c + r * Math.cos(a), c + r * Math.sin(a));
      i === 0 ? arc.move(p) : arc.addLine(p);
    }
    ctx.addPath(arc); ctx.strokePath();
  }
  ctx.setFont(Font.boldSystemFont(size * 0.34));
  ctx.setTextColor(TEXT_MAIN);
  ctx.setTextAlignedCenter();
  ctx.drawTextInRect(text, new Rect(0, size * 0.28, size, size * 0.5));
  return ctx.getImage();
}

// --- ВИДЖЕТ ---
const w = new ListWidget();
w.backgroundColor = BG_COLOR;
w.setPadding(10, 14, 10, 14);
w.refreshAfterDate = new Date(Date.now() + 60 * 1000); // обновление раз в минуту

const row = w.addStack();
row.layoutHorizontally();

// левая колонка
const left = row.addStack();
left.layoutVertically();
left.size = new Size(140, 0);

const dayT = left.addText(DAY_NAMES[day].toUpperCase());
dayT.font = Font.boldSystemFont(9); dayT.textColor = TEXT_DIM;
const head = left.addStack();
const t1 = head.addText(room !== "" ? (isNaN(room) ? `${room}  ` : `каб. ${room}  `) : "");
t1.font = Font.systemFont(11); t1.textColor = TEXT_DIM;
const t2 = head.addText(label);
t2.font = Font.boldSystemFont(11); t2.textColor = ACCENT;

left.addSpacer(2);
const ttl = left.addText(title);
ttl.font = Font.boldSystemFont(20); ttl.textColor = TEXT_MAIN;
ttl.minimumScaleFactor = 0.5; ttl.lineLimit = 2;

left.addSpacer();
const bottom = left.addStack();
bottom.centerAlignContent();
const ring = bottom.addImage(drawRing(120, progress, ringText));
ring.imageSize = new Size(46, 46);
bottom.addSpacer(8);
const nx = bottom.addStack();
nx.layoutVertically();
const nl = nx.addText("Далее:");
nl.font = Font.systemFont(10); nl.textColor = TEXT_DIM;
const nn = nx.addText(next !== -1 ? `${lessons[next][0]} (${lessons[next][1]})` : "—");
nn.font = Font.boldSystemFont(11); nn.textColor = TEXT_MAIN; nn.lineLimit = 1;

row.addSpacer();

// правая колонка: список уроков
const right = row.addStack();
right.layoutVertically();
right.size = new Size(150, 0);
lessons.forEach(([name, cab], i) => {
  const isCur = i === current;
  const isPast = nowMin >= toMin(BELLS[i][1]);
  const line = right.addText(`${i + 1}. ${name} (${cab})`);
  line.font = isCur ? Font.boldSystemFont(10) : Font.systemFont(10);
  line.textColor = isCur ? ACCENT : isPast ? TEXT_PAST : TEXT_DIM;
  line.lineLimit = 1;
  right.addSpacer(1);
});

if (config.runsInWidget) Script.setWidget(w);
else w.presentMedium();
Script.complete();
