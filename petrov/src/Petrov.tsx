// Мультик «Петров»: плоские нарисованные герои в 3D-Париже, всё кодом (three.js внутри Remotion).
// Движок (герои, камера, контур, субтитры, кинообработка) из примера «Башня на металлолом»; мир и сюжет новые.
import React, { useMemo } from "react";
import { AbsoluteFill, Audio, staticFile, useCurrentFrame, interpolate, Easing, random, spring } from "remotion";
import { ThreeCanvas } from "@remotion/three";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { loadFont } from "@remotion/google-fonts/Montserrat";
import { WORDS, VOICE_END } from "./golos";

const { fontFamily } = loadFont("normal", { weights: ["900"], subsets: ["cyrillic", "latin"] });
const INK = "#15110f";
type V3 = [number, number, number];

// ───────────────────────── время: фразы и субтитры ─────────────────────────
// Мультик «Петров»: подполковник, не поверивший компьютеру (26.09.1983). Сцена расписана по плановым кадрам фраз.
const TEXTS = [
  "Мир однажды спас человек, который не поверил компьютеру.",
  "Подмосковье, двадцать шестое сентября, восемьдесят третий год. Ночь, обычная смена. Подполковник Станислав Петров дежурит в бункере.",
  "Вдруг экран загорается красным: Америка запустила ракеты. Сначала одну, потом ещё четыре.",
  "Сирена воет. По инструкции он обязан сообщить о нападении. Один звонок, и начнётся война.",
  "Но почему он не поверил?",
  "Понимаешь, настоящий удар не начинают с пяти ракет. Его начинают со всех сразу. Значит, это ошибка.",
  "Так и вышло: спутник принял блики солнца на облаках за запуск ракет. Никакой атаки не было.",
  "Солнце, кстати, до сих пор ни в чём не признаётся.",
];
const PHRASES: { from: number; to: number; text: string }[] = (() => {
  let t = 0;
  return TEXTS.map((text) => {
    const from = t;
    t += text.split(" ").length * 10.7;
    const p = { from: Math.round(from), to: Math.round(t), text };
    t += 5;
    return p;
  });
})();
const S = PHRASES.map((p) => p.from);
const E = PHRASES.map((p) => p.to);

export const PETROV_DUR = Math.ceil(VOICE_END + 34);

// опорные точки: (кадр видео, плановый кадр сцены): начала фраз и конец последней (концы коротких фраз
// не держим, иначе на «Но почему он поверил?» сцена неслась бы почти вдвое быстрее)
const ANCHORS: [number, number][] = (() => {
  const out: [number, number][] = [];
  let k = 0;
  for (const p of PHRASES) {
    const n = p.text.split(" ").length;
    const first = WORDS[k];
    const last = WORDS[k + n - 1];
    out.push([first.s, p.from]);
    k += n;
    if (k === WORDS.length) out.push([last.e, p.to]);
  }
  return out;
})();
// монотонная кубическая кривая (Фритч–Карлсон): без рывков скорости на стыках
const WARP = (() => {
  const xs = ANCHORS.map((a) => a[0]);
  const ys = ANCHORS.map((a) => a[1]);
  const n = xs.length;
  const d = xs.slice(0, -1).map((x, i) => (ys[i + 1] - ys[i]) / (xs[i + 1] - x));
  const m = xs.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return { xs, ys, m, d };
})();
export const sceneFrame = (v: number): number => {
  const { xs, ys, m } = WARP;
  const n = xs.length;
  if (v <= xs[0]) return ys[0] + (v - xs[0]) * m[0];
  if (v >= xs[n - 1]) return ys[n - 1] + (v - xs[n - 1]) * 1;
  let i = 0;
  while (v > xs[i + 1]) i++;
  const h = xs[i + 1] - xs[i];
  const t = (v - xs[i]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
};

const KEYS = new Set(["не", "компьютеру.", "красным:", "ракеты.", "четыре.", "война.", "поверил?", "ошибка.", "солнца", "признаётся.", "Америка", "сирена"].map((s) => s.toLowerCase().replace(/[.,:?!]/g, "")));
const norm = (w: string) => w.toLowerCase().replace(/[.,:?!]/g, "");
type Chunk = { from: number; to: number; words: string[] };
// субтитры по настоящим словам: группы до трёх слов или до знака препинания; группа появляется чуть раньше
// своего первого слова и держится до следующей (короткие паузы не оставляют пустой кадр)
const CHUNKS: Chunk[] = (() => {
  const groups: { words: string[]; s: number; e: number }[] = [];
  let cur: { words: string[]; s: number; e: number } | null = null;
  for (const w of WORDS) {
    if (!cur) cur = { words: [], s: w.s, e: w.e };
    cur.words.push(w.t);
    cur.e = w.e;
    if (cur.words.length >= 3 || /[.,:?!]$/.test(w.t)) {
      groups.push(cur);
      cur = null;
    }
  }
  if (cur) groups.push(cur);
  return groups.map((g, i) => {
    const from = i === 0 ? 0 : Math.max(0, Math.round(g.s - 2)); // хук стоит с нулевого кадра
    const next = groups[i + 1];
    const to = next && next.s - g.e < 14 ? Math.round(next.s - 2) : Math.round(g.e + 10);
    return { from, to, words: g.words };
  });
})();
// ───────────────────────── свет по сюжету ─────────────────────────
// alarm: сила красной тревоги (мигалки и красный свет); bloom: свечение ярких мест (экраны, лампы)
type Mood = { hemiSky: string; hemiGround: string; hemiI: number; sun: string; sunI: number; sunPos: V3; tint: string; bloom: number; alarm: number; bg: string };
const CALM: Mood = { hemiSky: "#e4f3ec", hemiGround: "#6e8a80", hemiI: 1.5, sun: "#fff4d8", sunI: 1.5, sunPos: [3, 8, 10], tint: "#ffffff", bloom: 0.2, alarm: 0, bg: "#1b2a2a" };
const ALARM: Mood = { hemiSky: "#ffb3a3", hemiGround: "#5a3030", hemiI: 1.0, sun: "#ff9a8a", sunI: 1.0, sunPos: [3, 8, 10], tint: "#ffd2c8", bloom: 0.5, alarm: 1, bg: "#2a1414" };
const COLD: Mood = { hemiSky: "#a9bdf0", hemiGround: "#3a4058", hemiI: 0.95, sun: "#9fb4ff", sunI: 0.9, sunPos: [-3, 8, 10], tint: "#b9c6ee", bloom: 0.4, alarm: 0.25, bg: "#10162a" };
const WARM: Mood = { hemiSky: "#fff3d8", hemiGround: "#8a7a5a", hemiI: 1.7, sun: "#ffe9b8", sunI: 1.8, sunPos: [4, 8, 10], tint: "#fff6e6", bloom: 0.28, alarm: 0, bg: "#2a2a1b" };
const MOODS: [number, Mood][] = [
  [0, ALARM], [S[0] + 80, ALARM], [S[1] + 6, CALM], [S[2] + 50, CALM], [S[2] + 70, ALARM], [S[4] - 6, ALARM],
  [S[4] + 6, COLD], [E[4] + 4, COLD], [S[5] + 90, CALM], [S[6] + 80, CALM], [S[6] + 130, WARM], [E[7] + 40, WARM],
];
const lerpMood = (a: Mood, b: Mood, t: number): Mood => {
  const c = (x: string, y: string) => "#" + new THREE.Color(x).lerp(new THREE.Color(y), t).getHexString();
  const n = (x: number, y: number) => x + (y - x) * t;
  return {
    hemiSky: c(a.hemiSky, b.hemiSky), hemiGround: c(a.hemiGround, b.hemiGround), hemiI: n(a.hemiI, b.hemiI), sun: c(a.sun, b.sun), sunI: n(a.sunI, b.sunI),
    sunPos: [n(a.sunPos[0], b.sunPos[0]), n(a.sunPos[1], b.sunPos[1]), n(a.sunPos[2], b.sunPos[2])], tint: c(a.tint, b.tint), bloom: n(a.bloom, b.bloom), alarm: n(a.alarm, b.alarm), bg: c(a.bg, b.bg),
  };
};
const moodAt = (f: number): Mood => {
  for (let i = 0; i < MOODS.length - 1; i++) {
    const [f0, m0] = MOODS[i];
    const [f1, m1] = MOODS[i + 1];
    if (f >= f0 && f < f1) {
      const t = (f - f0) / (f1 - f0);
      return lerpMood(m0, m1, t * t * (3 - 2 * t));
    }
  }
  return MOODS[MOODS.length - 1][1];
};

// ───────────────────────── камера ─────────────────────────
const CAM: [number, V3, V3, number, number][] = [
  [0, [0.0, 2.35, 5.6], [0, 2.45, -1], 4.2, 2.5],
  [S[0] + 60, [0.1, 2.5, 6.4], [0, 2.7, -1], 5.0, 3],
  [S[1] + 10, [0.0, 2.9, 10.5], [0, 2.7, -1], 9, 2],
  [S[1] + 100, [-0.3, 2.6, 8.6], [0, 2.7, -1], 7.2, 3],
  [S[2] + 20, [0.0, 2.5, 7.2], [0, 2.8, -1], 5.8, 3.5],
  [S[2] + 80, [0.0, 2.3, 6.2], [0, 2.4, 0], 4.8, 4],
  [S[3] + 30, [0.2, 2.2, 6.0], [0, 2.3, 0], 4.6, 4],
  [S[4], [0.0, 1.95, 4.2], [0, 1.95, 0], 2.8, 7],
  [E[4] + 6, [0.05, 1.95, 3.9], [0, 1.95, 0], 2.6, 8],
  [S[5] + 10, [0.0, 2.3, 6.4], [0, 2.4, 0], 5.0, 4],
  [S[5] + 90, [0.2, 2.7, 7.6], [0, 3.0, -1], 6.2, 3.5],
  [S[6] + 20, [0.0, 2.8, 8.4], [0, 3.1, -1], 7, 3],
  [S[7], [0.0, 2.7, 7.4], [0, 2.7, 0], 5.8, 3.5],
  [E[7] + 40, [0.0, 2.7, 8.4], [0, 2.4, -0.5], 7, 2],
];
// Монотонный кубический сплайн по времени: камера проходит точки маршрута без остановок и без перелётов,
// замедляется только в самом начале и в самом конце ролика.
const mono = (ts: number[], ys: number[], t: number) => {
  const n = ts.length;
  if (t <= ts[0]) return ys[0];
  if (t >= ts[n - 1]) return ys[n - 1];
  let i = 0;
  while (t > ts[i + 1]) i++;
  const d = (k: number) => (ys[k + 1] - ys[k]) / (ts[k + 1] - ts[k]);
  const m = (k: number) => {
    if (k === 0 || k === n - 1) return 0;
    const a = d(k - 1);
    const b = d(k);
    if (a * b <= 0) return 0;
    const h0 = ts[k] - ts[k - 1];
    const h1 = ts[k + 1] - ts[k];
    const w1 = 2 * h1 + h0;
    const w2 = h1 + 2 * h0;
    return (w1 + w2) / (w1 / a + w2 / b);
  };
  const h = ts[i + 1] - ts[i];
  const s = (t - ts[i]) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * ys[i] + (s3 - 2 * s2 + s) * h * m(i) + (-2 * s3 + 3 * s2) * ys[i + 1] + (s3 - s2) * h * m(i + 1);
};
const CAM_T = CAM.map((k) => k[0]);
const camAt = (f: number) => {
  const comp = (sel: (k: (typeof CAM)[number]) => number) => mono(CAM_T, CAM.map(sel), f);
  // лёгкое дыхание камеры «с рук»
  const hx = 0.03 * Math.sin(f / 41) + 0.012 * Math.sin(f / 17 + 1);
  const hy = 0.02 * Math.sin(f / 37 + 2);
  const pos: V3 = [comp((k) => k[1][0]) + hx, comp((k) => k[1][1]) + hy, comp((k) => k[1][2])];
  const target: V3 = [comp((k) => k[2][0]) + 0.6 * hx, comp((k) => k[2][1]) + 0.012 * Math.sin(f / 29), comp((k) => k[2][2])];
  return { pos, target, focus: comp((k) => k[3]), aperture: comp((k) => k[4]) };
};

// ───────────────────────── материалы и контур ─────────────────────────
const GRAD = (() => {
  const d = new Uint8Array([105, 185, 255]);
  const t = new THREE.DataTexture(d, 3, 1, THREE.RedFormat);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
})();
const inkPlain = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
const inkCache = new Map<string, THREE.MeshBasicMaterial>();
// контур для гладких предметов: оболочка, раздутая вдоль нормалей на одинаковую толщину
const inkMat = (t: number) => {
  const key = t.toFixed(3);
  let m = inkCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>\ntransformed += normal * ${key};`);
    };
    m.customProgramCacheKey = () => "ink" + key;
    inkCache.set(key, m);
  }
  return m;
};
const T = 0.06; // толщина контура в мире

const Toon: React.FC<{ color?: string; map?: THREE.Texture; emissive?: string; emissiveIntensity?: number }> = ({ color = "#ffffff", map, emissive, emissiveIntensity }) => (
  <meshToonMaterial color={color} map={map ?? null} gradientMap={GRAD} emissive={emissive ?? "#000000"} emissiveIntensity={emissiveIntensity ?? 0} />
);

// коробка с контуром ровной толщины
const InkBox: React.FC<{ size: V3; position: V3; rotation?: V3; quaternion?: THREE.Quaternion; color?: string; mats?: THREE.Material[]; t?: number; shadow?: boolean }> = ({ size, position, rotation, quaternion, color, mats, t = T, shadow = true }) => {
  const geo = useMemo(() => new THREE.BoxGeometry(...size), [size[0], size[1], size[2]]);
  const geoO = useMemo(() => new THREE.BoxGeometry(size[0] + 2 * t, size[1] + 2 * t, size[2] + 2 * t), [size[0], size[1], size[2], t]);
  return (
    <group position={position} rotation={rotation ?? [0, 0, 0]} quaternion={quaternion}>
      <mesh geometry={geo} castShadow={shadow} receiveShadow material={mats}>
        {!mats && <Toon color={color} />}
      </mesh>
      <mesh geometry={geoO} material={inkPlain} />
    </group>
  );
};
// гладкий предмет с контуром вдоль нормалей
const InkMesh: React.FC<{ geo: THREE.BufferGeometry; position: V3; rotation?: V3; color: string; t?: number; map?: THREE.Texture; emissive?: string; emissiveIntensity?: number }> = ({ geo, position, rotation, color, t = T, map, emissive, emissiveIntensity }) => (
  <group position={position} rotation={rotation ?? [0, 0, 0]}>
    <mesh geometry={geo} castShadow receiveShadow>
      <Toon color={color} map={map} emissive={emissive} emissiveIntensity={emissiveIntensity} />
    </mesh>
    <mesh geometry={geo} material={inkMat(t)} />
  </group>
);

const canvas = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
};
const tex = (c: HTMLCanvasElement, repeat?: [number, number]) => {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
};
const shade = (hex: string, k: number) => {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + k)));
  return "#" + c.getHexString();
};

// ───────────────────────── герои: плоская картинка на холсте ─────────────────────────
type Face = "neutral" | "sly" | "laugh" | "eager" | "think" | "suspicious" | "whisper" | "shame" | "happy" | "run" | "shock";
type Hand = [number, number, number]; // x, y на холсте 512×1024 и сторона сгиба локтя
type Item = "cane" | "bag" | "smallbag" | "suitcase" | null;
type Look = { id: string; coat: string; pants: string; skin: string; hair: string; shoe: string; hat: "top" | "bowler" | "cap" | "lady"; hatColor: string; mustache?: boolean; beard?: boolean; dress?: string; round?: boolean; tie?: string; nose?: string };
// open: насколько открыт рот 0..1; walk: фаза шага в радианах или null; tilt: наклон головы; blink: глаза закрыты
type Pose = { face: Face; open: number; hL: Hand; hR: Hand; iL?: Item; iR?: Item; walk: number | null; tilt: number; blink: boolean };

const R = {
  rest: [362, 738, -1] as Hand,
  point: [480, 250, 1] as Hand,
  offer: [458, 600, 1] as Hand,
  mouth: [300, 392, 1] as Hand,
  belly: [302, 650, -1] as Hand,
  cross: [192, 600, -1] as Hand,
  clasp: [276, 708, -1] as Hand,
  carry: [404, 720, -1] as Hand,
  swingF: [440, 610, 1] as Hand,
  up: [452, 300, 1] as Hand,
};
const mir = (h: Hand): Hand => [512 - h[0], h[1], -h[2]];

const FACES: Record<Face, { eyes: string; brows: string; shut: string; talk: string; blush?: number }> = {
  neutral: { eyes: "open", brows: "flat", shut: "smile", talk: "talk" },
  sly: { eyes: "half", brows: "raise", shut: "smirk", talk: "talk" },
  laugh: { eyes: "laugh", brows: "up", shut: "grin", talk: "laughOpen" },
  eager: { eyes: "wide", brows: "up", shut: "grin", talk: "talk" },
  think: { eyes: "side", brows: "raise", shut: "flat", talk: "o" },
  suspicious: { eyes: "half", brows: "angry", shut: "frown", talk: "talk" },
  whisper: { eyes: "side", brows: "raise", shut: "o", talk: "smirk" },
  shame: { eyes: "down", brows: "sad", shut: "wobble", talk: "wobble", blush: 1 },
  happy: { eyes: "laugh", brows: "up", shut: "grin", talk: "grin", blush: 0.5 },
  run: { eyes: "wide", brows: "up", shut: "grin", talk: "laughOpen" },
  shock: { eyes: "wide", brows: "up", shut: "o", talk: "talk" },
};

const LW = 16; // толщина чёрной линии на холсте героя
const SS = 2; // холст героя рисуется вдвое крупнее (1024×2048): чёткость на крупных планах
// у каждого героя один свой холст и одна текстура: перерисовка только когда поза изменилась
const heroSlots = new Map<string, { c: HTMLCanvasElement; g: CanvasRenderingContext2D; t: THREE.CanvasTexture; key: string }>();
const qn = (v: number, s: number) => Math.round(v / s) * s;
const quantPose = (p: Pose): Pose => ({
  ...p,
  open: qn(p.open, 0.125),
  tilt: qn(p.tilt, 0.004),
  walk: p.walk === null ? null : qn(p.walk, 0.06),
  hL: [Math.round(p.hL[0]), Math.round(p.hL[1]), qn(p.hL[2], 0.04)],
  hR: [Math.round(p.hR[0]), Math.round(p.hR[1]), qn(p.hR[2], 0.04)],
});

const ik = (S: [number, number], H: [number, number], bend: number, L1 = 128, L2 = 128) => {
  let dx = H[0] - S[0];
  let dy = H[1] - S[1];
  let d = Math.hypot(dx, dy);
  const maxD = L1 + L2 - 1;
  if (d > maxD) {
    H = [S[0] + (dx / d) * maxD, S[1] + (dy / d) * maxD];
    dx = H[0] - S[0];
    dy = H[1] - S[1];
    d = maxD;
  }
  const a = Math.atan2(dy, dx);
  const b = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
  const ang = a + bend * b;
  return { E: [S[0] + Math.cos(ang) * L1, S[1] + Math.sin(ang) * L1] as [number, number], H };
};

const drawHero = (look: Look, rawPose: Pose) => {
  const pose = quantPose(rawPose);
  const key = JSON.stringify(pose);
  let slot = heroSlots.get(look.id);
  if (!slot) {
    const [c0, g0] = canvas(512 * SS, 1024 * SS);
    const t0 = tex(c0);
    slot = { c: c0, g: g0, t: t0, key: "" };
    heroSlots.set(look.id, slot);
  }
  if (slot.key === key) return slot.t;
  slot.key = key;
  const g = slot.g;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, slot.c.width, slot.c.height);
  g.setTransform(SS, 0, 0, SS, 0, 0);
  g.lineJoin = "round";
  g.lineCap = "round";
  const fillStroke = (fill: string, lw = LW) => {
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = lw;
    g.stroke();
  };
  const ell = (x: number, y: number, rx: number, ry: number, fill: string, lw = LW) => {
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    fillStroke(fill, lw);
  };
  const limb = (pts: [number, number][], w: number, color: string) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
    g.strokeStyle = INK;
    g.lineWidth = w + LW * 2;
    g.stroke();
    g.strokeStyle = color;
    g.lineWidth = w;
    g.stroke();
  };
  const cx = 256;
  const hy = 330;
  const hr = 132;

  // ноги: шаг непрерывный по фазе, ступня поднимается, когда идёт вперёд
  let fL: [number, number] = [208, 955];
  let fR: [number, number] = [304, 955];
  if (pose.walk !== null) {
    const s = Math.sin(pose.walk) * 46;
    const cw = Math.cos(pose.walk);
    fL = [208 - s, 955 - Math.max(0, cw) * 34];
    fR = [304 + s, 955 - Math.max(0, -cw) * 34];
  }
  const hipY = look.dress ? 860 : look.round ? 790 : 760;
  const legW = look.dress ? 34 : 64;
  const legColor = look.dress ? look.skin : look.pants;
  limb([[214, hipY], fL], legW, legColor);
  limb([[298, hipY], fR], legW, legColor);
  ell(fL[0] - 10, fL[1] + 16, 46, 24, look.shoe);
  ell(fR[0] + 10, fR[1] + 16, 46, 24, look.shoe);

  // тело: заливка, собственная тень слева (свет справа), блик, обводка
  const bodyPath = () => {
    g.beginPath();
    if (look.dress) {
      g.moveTo(196, 452);
      g.lineTo(316, 452);
      g.quadraticCurveTo(350, 640, 384, 872);
      g.lineTo(128, 872);
      g.quadraticCurveTo(162, 640, 196, 452);
      g.closePath();
    } else if (look.round) g.ellipse(cx, 628, 150, 178, 0, 0, Math.PI * 2);
    else g.roundRect(150, 448, 212, 330, 56);
  };
  const base = look.dress ?? look.coat;
  bodyPath();
  g.fillStyle = base;
  g.fill();
  g.save();
  bodyPath();
  g.clip();
  g.fillStyle = shade(base, -0.1);
  g.fillRect(0, 380, 512, 560);
  g.fillStyle = base;
  g.beginPath();
  g.ellipse(cx + 70, 610, 168, 270, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "rgba(255,255,255,0.14)";
  g.beginPath();
  g.ellipse(cx + 66, 530, 34, 62, -0.25, 0, Math.PI * 2);
  g.fill();
  g.restore();
  bodyPath();
  g.strokeStyle = INK;
  g.lineWidth = LW;
  g.stroke();
  if (look.dress) {
    g.beginPath();
    g.moveTo(176, 600);
    g.lineTo(336, 600);
    g.strokeStyle = shade(look.dress, -0.2);
    g.lineWidth = 22;
    g.stroke();
    // складки юбки
    g.strokeStyle = shade(look.dress, -0.14);
    g.lineWidth = 6;
    for (const x of [200, 256, 312]) {
      g.beginPath();
      g.moveTo(x, 640);
      g.quadraticCurveTo(x + (x - 256) * 0.3, 760, x + (x - 256) * 0.45, 860);
      g.stroke();
    }
  } else if (!look.round) {
    // лацканы и карман пиджака
    g.strokeStyle = shade(look.coat, -0.22);
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(214, 456);
    g.lineTo(240, 600);
    g.moveTo(298, 456);
    g.lineTo(272, 600);
    g.moveTo(176, 700);
    g.lineTo(220, 700);
    g.stroke();
  }
  if (!look.dress) {
    // рубашка и галстук
    g.beginPath();
    g.moveTo(218, 452);
    g.lineTo(294, 452);
    g.lineTo(256, 566);
    g.closePath();
    fillStroke("#fbf7ee", 10);
    if (look.tie) {
      g.beginPath();
      g.moveTo(256, 462);
      g.lineTo(270, 486);
      g.lineTo(256, 548);
      g.lineTo(242, 486);
      g.closePath();
      fillStroke(look.tie, 8);
    }
    for (const by of look.round ? [620, 700] : [620, 690]) ell(256, by, 9, 9, INK, 2);
  }

  // голова целиком наклоняется вокруг шеи
  g.save();
  g.translate(cx, 470);
  g.rotate(pose.tilt);
  g.translate(-cx, -470);
  // волосы сзади (у дамы) и уши
  if (look.hat === "lady") ell(cx, hy + 10, hr + 26, hr + 16, look.hair);
  ell(cx - hr, hy + 6, 24, 30, look.skin, 12);
  ell(cx + hr, hy + 6, 24, 30, look.skin, 12);
  // голова: собственная тень слева, блик справа сверху
  ell(cx, hy, hr, hr, look.skin);
  g.save();
  g.beginPath();
  g.arc(cx, hy, hr - LW / 2, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = shade(look.skin, -0.075);
  g.fillRect(cx - hr, hy - hr, hr * 2, hr * 2);
  g.fillStyle = look.skin;
  g.beginPath();
  g.arc(cx + 24, hy - 16, hr - 8, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "rgba(255,255,255,0.32)";
  g.beginPath();
  g.ellipse(cx + 62, hy - 70, 26, 16, -0.5, 0, Math.PI * 2);
  g.fill();
  g.restore();
  g.beginPath();
  g.arc(cx, hy, hr, 0, Math.PI * 2);
  g.strokeStyle = INK;
  g.lineWidth = LW;
  g.stroke();
  // волосы по бокам
  if (look.hat !== "lady") {
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(cx + s * (hr - 20), hy - 52, 30, 52, s * 0.35, 0, Math.PI * 2);
      fillStroke(look.hair, 12);
    }
  }
  // румянец
  const F = FACES[pose.face];
  if (F.blush) {
    g.fillStyle = `rgba(255,70,70,${0.35 + 0.3 * F.blush})`;
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(cx + s * 80, hy + 44, 30, 18, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (F.blush >= 1) {
      g.save();
      g.beginPath();
      g.arc(cx, hy, hr - LW / 2, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = "rgba(255,60,60,0.22)";
      g.fillRect(0, hy - 20, 512, 200);
      g.restore();
    }
  }
  // глаза
  const ey = hy - 12;
  const canBlink = pose.blink && (F.eyes === "open" || F.eyes === "wide" || F.eyes === "side" || F.eyes === "half");
  for (const x of [cx - 50, cx + 50]) {
    if (canBlink) {
      g.beginPath();
      g.moveTo(x - 24, ey + 2);
      g.quadraticCurveTo(x, ey + 16, x + 24, ey + 2);
      g.strokeStyle = INK;
      g.lineWidth = 10;
      g.stroke();
      continue;
    }
    switch (F.eyes) {
      case "open":
        ell(x, ey, 20, 26, INK, 1);
        ell(x + 7, ey - 10, 7, 7, "#ffffff", 0.1);
        break;
      case "wide":
        ell(x, ey, 31, 35, "#ffffff", 9);
        ell(x, ey + 3, 14, 15, INK, 1);
        ell(x + 5, ey - 3, 5, 5, "#ffffff", 0.1);
        break;
      case "laugh":
        g.beginPath();
        g.arc(x, ey + 14, 24, Math.PI * 1.12, Math.PI * 1.88);
        g.strokeStyle = INK;
        g.lineWidth = 11;
        g.stroke();
        break;
      case "half":
        ell(x, ey + 7, 20, 19, INK, 1);
        g.beginPath();
        g.moveTo(x - 27, ey - 2);
        g.lineTo(x + 27, ey - 2);
        g.strokeStyle = INK;
        g.lineWidth = 10;
        g.stroke();
        g.fillStyle = look.skin;
        g.fillRect(x - 30, ey - 34, 60, 27);
        break;
      case "down":
        ell(x, ey + 12, 17, 16, INK, 1);
        g.beginPath();
        g.moveTo(x - 24, ey - 2);
        g.quadraticCurveTo(x, ey + 6, x + 24, ey - 2);
        g.strokeStyle = INK;
        g.lineWidth = 9;
        g.stroke();
        break;
      case "side":
        ell(x, ey, 26, 30, "#ffffff", 8);
        ell(x + 11, ey - 8, 13, 15, INK, 1);
        break;
    }
  }
  // брови
  const by = hy - 62;
  g.strokeStyle = INK;
  g.lineWidth = 12;
  const brow = (x1: number, y1: number, x2: number, y2: number, arc = 0) => {
    g.beginPath();
    g.moveTo(x1, y1);
    g.quadraticCurveTo((x1 + x2) / 2, (y1 + y2) / 2 - arc, x2, y2);
    g.stroke();
  };
  switch (F.brows) {
    case "flat":
      brow(178, by, 228, by, 6);
      brow(284, by, 334, by, 6);
      break;
    case "up":
      brow(176, by - 14, 228, by - 18, 12);
      brow(284, by - 18, 336, by - 14, 12);
      break;
    case "angry":
      brow(176, by - 8, 230, by + 12, 0);
      brow(282, by + 12, 336, by - 8, 0);
      break;
    case "sad":
      brow(176, by + 10, 230, by - 10, 0);
      brow(282, by - 10, 336, by + 10, 0);
      break;
    case "raise":
      brow(178, by + 2, 228, by + 2, 4);
      brow(284, by - 18, 336, by - 10, 16);
      break;
  }
  // нос
  ell(cx, hy + 26, look.round ? 30 : 20, look.round ? 24 : 16, look.nose ?? shade(look.skin, -0.08), 9);
  // рот
  const my = hy + 72;
  const o = pose.open;
  const mouth = o > 0.15 ? F.talk : F.shut;
  g.strokeStyle = INK;
  g.lineWidth = 11;
  switch (mouth) {
    case "smile":
      g.beginPath();
      g.arc(cx, my - 22, 40, Math.PI * 0.22, Math.PI * 0.78);
      g.stroke();
      break;
    case "grin":
      g.beginPath();
      g.moveTo(cx - 48, my - 10);
      g.quadraticCurveTo(cx, my + 66, cx + 48, my - 10);
      g.closePath();
      fillStroke("#7a2620", 10);
      g.fillStyle = "#ffffff";
      g.fillRect(cx - 36, my - 6, 72, 12);
      break;
    case "laughOpen": {
      const d = 50 + 46 * o;
      g.beginPath();
      g.moveTo(cx - 58, my - 16);
      g.quadraticCurveTo(cx, my - 16 + d * 1.2, cx + 58, my - 16);
      g.closePath();
      fillStroke("#7a2620", 10);
      ell(cx, my - 16 + d * 0.55, 24, 12, "#e46a6a", 0.1);
      break;
    }
    case "talk":
      ell(cx, my + 6, 20 + 8 * o, 6 + 20 * o, "#7a2620", 10);
      if (o > 0.5) ell(cx, my + 12 + 8 * o, 12, 6, "#e46a6a", 0.1);
      break;
    case "o":
      ell(cx, my + 6, 13, 15, "#7a2620", 9);
      break;
    case "frown":
      g.beginPath();
      g.arc(cx, my + 34, 34, Math.PI * 1.22, Math.PI * 1.78);
      g.stroke();
      break;
    case "flat":
      g.beginPath();
      g.moveTo(cx - 26, my + 6);
      g.lineTo(cx + 26, my + 6);
      g.stroke();
      break;
    case "smirk":
      g.beginPath();
      g.moveTo(cx - 34, my + 6);
      g.quadraticCurveTo(cx + 6, my + 22, cx + 40, my - 14);
      g.stroke();
      break;
    case "wobble":
      g.beginPath();
      g.moveTo(cx - 36, my + 10);
      g.bezierCurveTo(cx - 20, my - 4, cx - 8, my + 22, cx + 4, my + 8);
      g.bezierCurveTo(cx + 14, my - 4, cx + 26, my + 18, cx + 38, my + 6);
      g.stroke();
      break;
  }
  // усы и борода
  if (look.mustache) {
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(cx, my - 26);
      g.quadraticCurveTo(cx + s * 30, my - 44, cx + s * 62, my - 22);
      g.quadraticCurveTo(cx + s * 70, my - 36, cx + s * 58, my - 44);
      g.strokeStyle = INK;
      g.lineWidth = 13;
      g.stroke();
    }
  }
  if (look.beard) {
    g.beginPath();
    g.moveTo(cx - 92, hy + 40);
    g.quadraticCurveTo(cx - 70, hy + 160, cx, hy + 168);
    g.quadraticCurveTo(cx + 70, hy + 160, cx + 92, hy + 40);
    g.quadraticCurveTo(cx, hy + 140, cx - 92, hy + 40);
    fillStroke(look.hair, 10);
  }
  // шляпы
  switch (look.hat) {
    case "top":
      g.beginPath();
      g.roundRect(184, 46, 144, 164, 10);
      fillStroke(look.hatColor);
      g.fillStyle = "#b8323a";
      g.fillRect(184 + LW / 2, 160, 144 - LW, 26);
      ell(cx, 208, 128, 22, look.hatColor);
      break;
    case "bowler":
      g.beginPath();
      g.arc(cx, 222, 104, Math.PI, Math.PI * 2);
      g.closePath();
      fillStroke(look.hatColor);
      ell(cx, 222, 140, 22, look.hatColor);
      break;
    case "cap":
      g.beginPath();
      g.ellipse(cx - 6, 236, 140, 74, 0, Math.PI, Math.PI * 2);
      g.closePath();
      fillStroke(look.hatColor);
      ell(cx + 40, 238, 118, 20, shade(look.hatColor, -0.08));
      break;
    case "lady":
      ell(cx, 214, 172, 30, look.hatColor);
      g.beginPath();
      g.ellipse(cx, 208, 96, 70, 0, Math.PI, Math.PI * 2);
      g.closePath();
      fillStroke(look.hatColor);
      g.fillStyle = "#ffd23f";
      g.fillRect(cx - 88, 186, 176, 18);
      g.beginPath();
      g.moveTo(cx + 60, 180);
      g.quadraticCurveTo(cx + 160, 40, cx + 200, 90);
      g.quadraticCurveTo(cx + 150, 110, cx + 80, 190);
      fillStroke("#ff6fae", 10);
      break;
  }
  g.restore();

  // руки и предметы
  const sh = look.round ? 110 : 84;
  const SL: [number, number] = [cx - sh, 496];
  const SR: [number, number] = [cx + sh, 496];
  const arms = [ik(SL, [pose.hL[0], pose.hL[1]], pose.hL[2]), ik(SR, [pose.hR[0], pose.hR[1]], pose.hR[2])];
  limb([SL, arms[0].E, arms[0].H], 56, look.coat === INK ? "#2b2b3a" : look.coat);
  limb([SR, arms[1].E, arms[1].H], 56, look.coat === INK ? "#2b2b3a" : look.coat);
  const item = (it: Item | undefined, E: [number, number], H: [number, number]) => {
    if (!it) return;
    const [hx, hy2] = H;
    if (it === "cane") {
      const dx = H[0] - E[0];
      const dy = H[1] - E[1];
      const d = Math.hypot(dx, dy);
      const up = dy / d < -0.3;
      const tip: [number, number] = up ? [hx + (dx / d) * 200, hy2 + (dy / d) * 200] : [hx + 14, 990];
      const tail: [number, number] = up ? [hx - (dx / d) * 30, hy2 - (dy / d) * 30] : [hx - 4, hy2 - 30];
      limb([tail, tip], 12, "#3a2418");
      ell(tip[0], tip[1], 11, 11, "#e8c35a", 6);
    } else if (it === "bag" || it === "smallbag") {
      const k = it === "bag" ? 1 : 0.55;
      g.beginPath();
      g.moveTo(hx - 22 * k, hy2 + 12 * k);
      g.quadraticCurveTo(hx - 96 * k, hy2 + 60 * k, hx - 84 * k, hy2 + 150 * k);
      g.quadraticCurveTo(hx, hy2 + 196 * k, hx + 84 * k, hy2 + 150 * k);
      g.quadraticCurveTo(hx + 96 * k, hy2 + 60 * k, hx + 22 * k, hy2 + 12 * k);
      g.closePath();
      fillStroke("#e0bd78", LW * (0.6 + 0.4 * k));
      ell(hx, hy2 + 112 * k, 30 * k, 30 * k, "#ffd23f", 10 * k + 2);
      ell(hx, hy2 + 112 * k, 14 * k, 14 * k, "#f2a91c", 4);
    } else if (it === "suitcase") {
      g.beginPath();
      g.roundRect(hx - 86, hy2 + 22, 172, 118, 16);
      fillStroke("#9a5530");
      g.beginPath();
      g.roundRect(hx - 30, hy2 - 6, 60, 34, 10);
      g.strokeStyle = INK;
      g.lineWidth = 12;
      g.stroke();
      g.fillStyle = "#e8c35a";
      g.fillRect(hx - 58, hy2 + 30, 14, 102);
      g.fillRect(hx + 44, hy2 + 30, 14, 102);
    }
  };
  item(pose.iL, arms[0].E, arms[0].H);
  item(pose.iR, arms[1].E, arms[1].H);
  ell(arms[0].H[0], arms[0].H[1], 30, 30, look.skin, 12);
  ell(arms[1].H[0], arms[1].H[1], 30, 30, look.skin, 12);

  slot.t.needsUpdate = true;
  return slot.t;
};

// lean: наклон всего тела; sx, sy: сжатие и растяжение (смех, смена эмоции)
type HeroState = { x: number; z: number; pose: Pose; bob: number; flip?: boolean; lean?: number; sx?: number; sy?: number } | null;
const heroGeo = new THREE.PlaneGeometry(1.2, 2.4);
heroGeo.translate(0, 1.2, 0);
const blobTex = (() => {
  const [c, g] = canvas(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(0,0,0,0.55)");
  gr.addColorStop(0.6, "rgba(0,0,0,0.25)");
  gr.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return tex(c);
})();
const Hero: React.FC<{ look: Look; st: HeroState; cam: V3; tint: string }> = ({ look, st, cam, tint }) => {
  if (!st) return null;
  const map = drawHero(look, st.pose);
  const yaw = Math.atan2(cam[0] - st.x, cam[2] - st.z);
  return (
    <group position={[st.x, 0, st.z]}>
      <group rotation={[0, yaw, 0]}>
        <group position={[0, st.bob, 0]} rotation={[0, 0, st.lean ?? 0]} scale={[(st.flip ? -1 : 1) * (st.sx ?? 1), st.sy ?? 1, 1]}>
          <mesh geometry={heroGeo} castShadow>
            <meshBasicMaterial map={map} color={tint} transparent alphaTest={0.35} side={THREE.DoubleSide} toneMapped={false} />
          </mesh>
        </group>
      </group>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={1 - Math.min(0.5, st.bob * 2)}>
        <planeGeometry args={[1.1, 0.7]} />
        <meshBasicMaterial map={blobTex} transparent depthWrite={false} />
      </mesh>
    </group>
  );
};

// ───────────────────────── кто где и что делает ─────────────────────────
const LOOK_G: Look = { id: "G", coat: "#2b2b3a", pants: "#23232f", skin: "#ffd9b5", hair: "#1b1716", shoe: "#1b1716", hat: "top", hatColor: "#1e1d26", mustache: true, tie: "#b8323a" };
const LOOK_P: Look = { id: "P", coat: "#a8683c", pants: "#6b4a33", skin: "#ffcfa0", hair: "#6b3f22", shoe: "#3a2418", hat: "bowler", hatColor: "#3b3530", round: true, tie: "#2f6fd0", nose: "#ff9f8a" };
const LOOK_D1: Look = { id: "D1", coat: "#3f7fd8", pants: "#3b3f4f", skin: "#f3c193", hair: "#3d2a1c", shoe: "#2a1d14", hat: "cap", hatColor: "#5a6a7a" };
const LOOK_D2: Look = { id: "D2", coat: "#6e9e4a", pants: "#4f4436", skin: "#e8b48a", hair: "#7a4a2a", shoe: "#2a1d14", hat: "cap", hatColor: "#8a5a3a", beard: true };
const LOOK_W: Look = { id: "W", coat: "#c8487a", pants: "#c8487a", skin: "#ffd9bc", hair: "#8a3a1f", shoe: "#5a1f33", hat: "lady", hatColor: "#7a3fb8", dress: "#d9508a" };

const K = (f: number, keys: [number, number][]) =>
  interpolate(f, keys.map((k) => k[0]), keys.map((k) => k[1]), { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.quad) });
// речь: рот открывается слогами разной высоты, а не щёлкает
const talk = (f: number, phase = 0) => {
  const v = Math.abs(Math.sin(f * 0.52 + phase)) * (0.55 + 0.45 * Math.sin(f * 0.17 + phase * 1.7));
  return Math.max(0, Math.min(1, v * 1.3));
};
const idleBob = (f: number, phase: number, amp = 0.025) => Math.sin((f + phase) / 7) * amp;
const walkPhase = (f: number, period = 14, phase = 0) => ((f + phase) / period) * Math.PI * 2;
const blinkAt = (f: number, phase: number) => {
  const p = 78 + ((phase * 17) % 41);
  return (f + phase * 13) % p < 3;
};
const between = (f: number, a: number, b: number) => f >= a && f < b;

// swing: размах рук при ходьбе; wob: живое покачивание головы поверх сглаженного наклона
type Raw = (f: number) => (NonNullable<HeroState> & { swing?: number; wob?: number }) | null;
// Позы сглаживаются окном ±6 кадров в обе стороны (рендер не в реальном времени, можно заглянуть вперёд):
// руки, локти, наклон головы и корпуса переходят плавно, а смена эмоции даёт короткий мультяшный «подскок».
const smooth = (fn: Raw, f: number, R0 = 6): HeroState => {
  const st = fn(f);
  if (!st) return null;
  let wsum = 0;
  const hL = [0, 0, 0];
  const hR = [0, 0, 0];
  let tilt = 0;
  let lean = 0;
  for (let k = -R0; k <= R0; k++) {
    const s = fn(f + k);
    if (!s) continue;
    const w = 0.5 + 0.5 * Math.cos((Math.PI * k) / (R0 + 1));
    for (let i = 0; i < 3; i++) {
      hL[i] += s.pose.hL[i] * w;
      hR[i] += s.pose.hR[i] * w;
    }
    tilt += s.pose.tilt * w;
    lean += (s.lean ?? 0) * w;
    wsum += w;
  }
  let L = hL.map((v) => v / wsum) as Hand;
  let Rr = hR.map((v) => v / wsum) as Hand;
  if (st.pose.walk !== null && (st.swing ?? 0) > 0) {
    const s = Math.sin(st.pose.walk) * 30 * (st.swing ?? 0);
    L = [L[0] + s * 0.4, L[1] - s, L[2]];
    Rr = [Rr[0] + s * 0.4, Rr[1] + s, Rr[2]];
  }
  // подскок при смене эмоции
  let age = 99;
  for (let k = 1; k <= 9; k++) {
    const p = fn(f - k);
    if (!p || p.pose.face !== st.pose.face) {
      age = k - 1;
      break;
    }
  }
  const pop = age < 9 && fn(f - age - 1) ? Math.sin((age / 9) * Math.PI) * 0.07 : 0;
  return {
    ...st,
    lean: lean / wsum,
    sx: (st.sx ?? 1) * (1 - pop * 0.6),
    sy: (st.sy ?? 1) * (1 + pop),
    pose: { ...st.pose, hL: L, hR: Rr, tilt: tilt / wsum + (st.wob ?? 0) },
  };
};

// ───────────────────────── герои «Петрова» ─────────────────────────
const LOOK_PET: Look = { id: "PET", coat: "#52653c", pants: "#3a4630", skin: "#ffd0a6", hair: "#3a2a20", shoe: "#1b1716", hat: "cap", hatColor: "#3f4e30", mustache: true, tie: "#a8322a" };
const LOOK_O1: Look = { id: "O1", coat: "#6b7656", pants: "#3b4432", skin: "#f3c193", hair: "#3d2a1c", shoe: "#1b1716", hat: "cap", hatColor: "#4a5640" };
const LOOK_O2: Look = { id: "O2", coat: "#5a6a76", pants: "#3b3f4f", skin: "#e8b48a", hair: "#7a4a2a", shoe: "#1b1716", hat: "cap", hatColor: "#3f4c58", beard: true };
const CHEEKS_L: Hand = [166, 402, -1];
const CHEEKS_R: Hand = [346, 402, 1];
const inPh = (f: number, i: number, a = 0, b = 0) => between(f, S[i] + a, E[i] + 5 + b);
const rawPetrov: Raw = (f) => {
  let pose: Pose = { face: "neutral", open: 0, hL: mir(R.rest), hR: R.rest, walk: null, tilt: 0, blink: blinkAt(f, 1) };
  let wob = 0;
  let sy = 1;
  if (inPh(f, 0)) pose = { ...pose, face: "suspicious", hL: mir(R.cross), hR: R.cross, tilt: -0.06 };
  if (inPh(f, 1)) pose = { ...pose, face: "neutral", hL: mir(R.clasp), hR: R.clasp, tilt: 0.02 };
  if (inPh(f, 1, 95)) pose = { ...pose, face: "think", tilt: 0.05 };
  if (inPh(f, 2)) pose = { ...pose, face: "neutral", hL: mir(R.clasp), hR: R.clasp };
  if (inPh(f, 2, 45)) {
    pose = { ...pose, face: "shock", hL: CHEEKS_L, hR: CHEEKS_R, tilt: 0 };
    sy = 1.02;
  }
  if (inPh(f, 3)) {
    pose = { ...pose, face: "think", hL: mir(R.rest), hR: R.mouth, tilt: 0.12 };
    wob = 0.025 * Math.sin(f / 6);
  }
  if (inPh(f, 4)) pose = { ...pose, face: "think", hL: mir(R.cross), hR: [272, 500, 1], tilt: 0.13 };
  if (inPh(f, 5)) {
    pose = { ...pose, face: "sly", hL: mir(R.rest), hR: R.point, tilt: -0.07 };
    wob = 0.03 * Math.sin(f / 9);
  }
  if (inPh(f, 6, 30)) pose = { ...pose, face: "happy", hL: mir(R.offer), hR: R.offer, tilt: -0.05 };
  if (inPh(f, 7)) pose = { ...pose, face: "sly", hL: mir(R.offer), hR: R.offer, tilt: 0.06 };
  if (inPh(f, 7, 40)) pose = { ...pose, face: "happy", tilt: 0.0 };
  return { x: 0, z: 1.4, pose, bob: idleBob(f, 0), sy, wob };
};
const rawOff = (f: number, x: number, phase: number, left: boolean): ReturnType<Raw> => {
  let pose: Pose = { face: "neutral", open: 0, hL: mir(R.rest), hR: R.rest, walk: null, tilt: left ? 0.04 : -0.04, blink: blinkAt(f, phase) };
  let bob = idleBob(f, phase * 3, 0.02);
  let lean = 0;
  let sy = 1;
  let wob = 0;
  if (inPh(f, 2, 45)) {
    pose = { ...pose, face: "shock", hL: CHEEKS_L, hR: CHEEKS_R, tilt: 0 };
    lean = left ? 0.05 : -0.05;
  }
  if (inPh(f, 3)) {
    pose = { ...pose, face: "run", hL: mir(R.up), hR: R.up, tilt: left ? -0.08 : 0.08 };
    bob = Math.abs(Math.sin((f + phase * 4) / 4)) * 0.1;
    lean = 0.07 * Math.sin((f + phase * 5) / 5);
  }
  if (inPh(f, 4)) pose = { ...pose, face: "shock", hL: CHEEKS_L, hR: CHEEKS_R, tilt: 0 };
  if (inPh(f, 5)) pose = { ...pose, face: "think", hL: mir(R.rest), hR: R.mouth, tilt: left ? 0.1 : -0.1 };
  if (inPh(f, 6, 40)) {
    pose = { ...pose, face: "happy", hL: mir(R.up), hR: R.up, tilt: left ? -0.06 : 0.06 };
    bob = Math.abs(Math.sin((f + phase * 4) / 5)) * 0.06;
  }
  if (inPh(f, 7)) {
    pose = { ...pose, face: "laugh", open: 0.55 + 0.45 * Math.abs(Math.sin((f + phase) / 3)), hL: mir(R.belly), hR: R.belly, tilt: -0.08 };
    bob = Math.abs(Math.sin((f + phase) / 4)) * 0.08;
    sy = 1 + 0.03 * Math.sin((f + phase) / 2);
    wob = 0.05 * Math.sin((f + phase) / 4);
  }
  return { x, z: -0.3, pose, bob, flip: !left, sy, lean, wob };
};

// ───────────────────────── экран на стене ─────────────────────────
type ScreenMode = { mode: "calm" | "alarm" | "rockets" | "mass" | "sun"; n: number };
const screenAt = (f: number): ScreenMode => {
  if (f < S[1]) return { mode: "rockets", n: 5 };
  if (f < S[2] + 40) return { mode: "calm", n: 0 };
  if (f < S[2] + 75) return { mode: "alarm", n: 0 };
  if (f < S[2] + 108) return { mode: "rockets", n: 1 };
  if (f < S[5] + 100) return { mode: "rockets", n: 5 };
  if (f < S[5] + 150) return { mode: "mass", n: 60 };
  if (f < S[6] + 40) return { mode: "rockets", n: 5 };
  return { mode: "sun", n: 0 };
};
const SW = 512;
const SH = 420;
const drawScreen = (g: CanvasRenderingContext2D, st: ScreenMode, f: number) => {
  const blink = Math.sin(f * 0.13) > 0.35; // медленное мигание: раз в ~1,6 с, а не стробоскоп
  g.clearRect(0, 0, SW, SH);
  const font = (px: number) => `900 ${px}px ${fontFamily}`;
  g.textAlign = "center";
  g.lineJoin = "round";
  const rocket = (x: number, y: number, s: number) => {
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    g.fillStyle = "#ffb02e";
    g.beginPath();
    g.moveTo(-9, 30);
    g.lineTo(0, 62 + 6 * Math.sin(f * 0.25 + x));
    g.lineTo(9, 30);
    g.fill();
    g.fillStyle = "#f2f2f2";
    g.strokeStyle = "#15110f";
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(0, -34);
    g.quadraticCurveTo(14, -10, 12, 32);
    g.lineTo(-12, 32);
    g.quadraticCurveTo(-14, -10, 0, -34);
    g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = "#ff3b30";
    g.beginPath();
    g.moveTo(0, -34);
    g.quadraticCurveTo(9, -22, 11, -12);
    g.lineTo(-11, -12);
    g.quadraticCurveTo(-9, -22, 0, -34);
    g.fill();
    g.restore();
  };
  if (st.mode === "calm") {
    g.fillStyle = "#06261a";
    g.fillRect(0, 0, SW, SH);
    g.strokeStyle = "#1f8a56";
    g.lineWidth = 3;
    for (const r of [60, 110, 160]) {
      g.beginPath();
      g.arc(256, 235, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(96, 235);
    g.lineTo(416, 235);
    g.moveTo(256, 75);
    g.lineTo(256, 395);
    g.stroke();
    const a = f * 0.09;
    g.strokeStyle = "#5dffa4";
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(256, 235);
    g.lineTo(256 + Math.cos(a) * 160, 235 + Math.sin(a) * 160);
    g.stroke();
    g.fillStyle = "#5dffa4";
    g.font = font(40);
    g.fillText("ВСЁ СПОКОЙНО", 256, 52);
  } else if (st.mode === "sun") {
    const gr = g.createLinearGradient(0, 0, 0, SH);
    gr.addColorStop(0, "#2f8cff");
    gr.addColorStop(1, "#bfe8ff");
    g.fillStyle = gr;
    g.fillRect(0, 0, SW, SH);
    // солнце: лучи, лицо и тёмные очки
    const sx = 300;
    const sy = 150;
    g.strokeStyle = "#ffd23f";
    g.lineWidth = 10;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + f * 0.01;
      g.beginPath();
      g.moveTo(sx + Math.cos(a) * 78, sy + Math.sin(a) * 78);
      g.lineTo(sx + Math.cos(a) * 112, sy + Math.sin(a) * 112);
      g.stroke();
    }
    g.fillStyle = "#ffd23f";
    g.strokeStyle = "#15110f";
    g.lineWidth = 7;
    g.beginPath();
    g.arc(sx, sy, 70, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = "#15110f";
    g.fillRect(sx - 56, sy - 22, 50, 28);
    g.fillRect(sx + 6, sy - 22, 50, 28);
    g.fillRect(sx - 8, sy - 18, 16, 8);
    g.strokeStyle = "#15110f";
    g.lineWidth = 7;
    g.beginPath();
    g.arc(sx, sy + 12, 34, 0.15 * Math.PI, 0.85 * Math.PI);
    g.stroke();
    // облака
    g.fillStyle = "#ffffff";
    g.strokeStyle = "#15110f";
    g.lineWidth = 6;
    const cloud = (x: number, y: number, s: number) => {
      const parts = (draw: () => void) => {
        for (const [cx, cy, r] of [[x - 50 * s, y + 10 * s, 36 * s], [x, y - 14 * s, 50 * s], [x + 56 * s, y + 8 * s, 40 * s]]) {
          g.beginPath();
          g.arc(cx, cy, r, 0, Math.PI * 2);
          draw();
        }
        g.beginPath();
        g.rect(x - 60 * s, y + 8 * s, 120 * s, 38 * s);
        draw();
      };
      g.strokeStyle = "#15110f";
      g.lineWidth = 14;
      parts(() => g.stroke());
      g.fillStyle = "#ffffff";
      parts(() => g.fill());
    };
    cloud(130, 270, 0.95);
    cloud(370, 300, 0.8);
    g.fillStyle = "#15110f";
    g.font = font(36);
    g.fillText("БЛИКИ НА ОБЛАКАХ", 256, 398);
  } else {
    // тревога: красный фон, мигающая надпись и ракеты
    const pulse = 0.5 + 0.5 * Math.sin(f * 0.13);
    g.fillStyle = st.mode === "alarm" ? `rgb(${120 + 80 * pulse},10,10)` : "#2a0c0c";
    g.fillRect(0, 0, SW, SH);
    g.strokeStyle = "rgba(255,80,60,0.35)";
    g.lineWidth = 2;
    for (let x = 0; x < SW; x += 64) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, SH);
      g.stroke();
    }
    for (let y = 0; y < SH; y += 64) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(SW, y);
      g.stroke();
    }
    g.fillStyle = blink ? "#ffffff" : "#ff4a3a";
    g.font = font(st.mode === "mass" ? 54 : 78);
    g.fillText(st.mode === "mass" ? "А НАСТОЯЩИЙ УДАР?" : "ПУСК!", 256, st.mode === "mass" ? 70 : 100);
    if (st.mode === "rockets") {
      for (let i = 0; i < st.n; i++) {
        const x = st.n === 1 ? 256 : 70 + (i * (SW - 140)) / (st.n - 1);
        rocket(x, 245 - 8 * Math.sin(f * 0.2 + i), 1.5);
      }
    } else if (st.mode === "mass") {
      for (let i = 0; i < st.n; i++) rocket(30 + random(`rx${i}`) * 452, 130 + random(`ry${i}`) * 270 - ((f * 1.2) % 40), 0.55);
    }
  }
};
const ScreenWall: React.FC<{ frame: number; fontReady: boolean }> = ({ frame }) => {
  const s = useMemo(() => {
    const [c, g] = canvas(SW, SH);
    return { c, g, t: tex(c) };
  }, []);
  drawScreen(s.g, screenAt(frame), frame);
  s.t.needsUpdate = true;
  return (
    <group position={[0, 3.55, -2.9]}>
      <InkBox size={[4.6, 3.6, 0.25]} position={[0, 0, 0]} color="#33413e" />
      <mesh position={[0, 0, 0.14]}>
        <planeGeometry args={[4.3, 3.53]} />
        <meshBasicMaterial map={s.t} toneMapped={false} />
      </mesh>
    </group>
  );
};

// ───────────────────────── бункер ─────────────────────────
const floorTex = () => {
  const [c, g] = canvas(256, 256);
  g.fillStyle = "#7c8f86";
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = "#6a7d75";
  g.fillRect(0, 0, 128, 128);
  g.fillRect(128, 128, 128, 128);
  g.strokeStyle = "#3d4e48";
  g.lineWidth = 6;
  g.strokeRect(0, 0, 256, 256);
  g.beginPath();
  g.moveTo(128, 0);
  g.lineTo(128, 256);
  g.moveTo(0, 128);
  g.lineTo(256, 128);
  g.stroke();
  return tex(c, [7, 8]);
};
const wallTex = () => {
  const [c, g] = canvas(256, 512);
  g.fillStyle = "#cfe0d6";
  g.fillRect(0, 0, 256, 512);
  g.fillStyle = "#4f877d";
  g.fillRect(0, 230, 256, 282);
  g.fillStyle = "#2f5a52";
  g.fillRect(0, 222, 256, 16);
  g.strokeStyle = "rgba(20,40,36,0.35)";
  g.lineWidth = 4;
  for (const x of [0, 128]) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 512);
    g.stroke();
  }
  return tex(c, [3, 1]);
};
const bannerTex = () => {
  const [c, g] = canvas(256, 96);
  g.fillStyle = "#c8261f";
  g.fillRect(0, 0, 256, 96);
  g.fillStyle = "#ffd23f";
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 38 : 16;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    g.lineTo(128 + Math.cos(a) * r, 48 + Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  return tex(c);
};
const glowTex2 = () => {
  const [c, g] = canvas(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,70,50,0.95)");
  gr.addColorStop(0.35, "rgba(255,50,30,0.4)");
  gr.addColorStop(1, "rgba(255,40,20,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return tex(c);
};
const Console: React.FC<{ x: number; mon: string }> = ({ x, mon }) => (
  <group position={[x, 0, -2.2]}>
    <InkBox size={[2.3, 0.95, 0.9]} position={[0, 0.475, 0]} color="#7d8c88" />
    <InkBox size={[2.3, 0.1, 1.0]} position={[0, 0.98, 0.02]} color="#3b4a46" />
    {[-0.55, 0.55].map((dx) => (
      <group key={dx} position={[dx, 1.45, -0.15]} rotation={[0, -dx * 0.2, 0]}>
        <InkBox size={[0.85, 0.62, 0.14]} position={[0, 0, 0]} color="#2a3633" />
        <mesh position={[0, 0, 0.09]}>
          <planeGeometry args={[0.7, 0.48]} />
          <meshBasicMaterial color={mon} toneMapped={false} />
        </mesh>
        <InkBox size={[0.18, 0.4, 0.18]} position={[0, -0.5, 0]} color="#2a3633" />
      </group>
    ))}
  </group>
);
const Bunker: React.FC<{ frame: number; mood: Mood }> = ({ frame, mood }) => {
  const floor = useMemo(() => floorTex(), []);
  const wall = useMemo(() => wallTex(), []);
  const banner = useMemo(() => bannerTex(), []);
  const glow = useMemo(() => glowTex2(), []);
  const pulse = 0.8 + 0.2 * Math.sin(frame * 0.13);
  const alarm = mood.alarm * pulse;
  const mon = new THREE.Color("#3dff9a").lerp(new THREE.Color("#ff4a3a"), Math.min(1, mood.alarm * 1.4)).getStyle();
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 6]} receiveShadow>
        <planeGeometry args={[7, 24]} />
        <Toon map={floor} />
      </mesh>
      <mesh position={[0, 3.1, -3]} receiveShadow>
        <planeGeometry args={[7, 6.2]} />
        <Toon map={wall} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 3.5, 3.1, 7]} rotation={[0, -s * Math.PI / 2, 0]} receiveShadow>
          <planeGeometry args={[20, 6.2]} />
          <Toon map={wall} />
        </mesh>
      ))}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 6.2, 7]}>
        <planeGeometry args={[7, 20]} />
        <Toon color="#6f8a84" />
      </mesh>
      {[-2, 3, 8].map((z) => (
        <InkBox key={z} size={[0.7, 0.08, 2.4]} position={[0, 6.1, z]} color="#ffffff" shadow={false} />
      ))}
      <mesh position={[0, 5.35, -2.88]}>
        <planeGeometry args={[2.6, 0.97]} />
        <meshBasicMaterial map={banner} toneMapped={false} />
      </mesh>
      <ScreenWall frame={frame} fontReady />
      <Console x={-1.7} mon={mon} />
      <Console x={1.7} mon={mon} />
      {/* красный телефон на правом пульте */}
      <group position={[2.35, 1.1, -2.0]}>
        <InkBox size={[0.4, 0.2, 0.34]} position={[0, 0.1, 0]} color="#d8342b" />
        <InkBox size={[0.46, 0.08, 0.12]} position={[0, 0.26, 0]} color="#b82820" />
      </group>
      {/* мигалки */}
      {[-2.9, 2.9].map((x) => (
        <group key={x}>
          <InkMesh geo={LAMP_GEO} position={[x, 5.0, -2.8]} color="#ff4a3a" emissive="#ff2a1a" emissiveIntensity={0.15 + alarm * 1.6} />
          <mesh position={[x, 5.0, -2.5]}>
            <planeGeometry args={[3.4, 3.4]} />
            <meshBasicMaterial map={glow} transparent blending={THREE.AdditiveBlending} depthWrite={false} opacity={alarm * 0.95} toneMapped={false} />
          </mesh>
        </group>
      ))}
      <pointLight position={[0, 4.4, 1]} color="#ff2a1a" intensity={alarm * 55} distance={16} decay={1.6} />
    </>
  );
};
const LAMP_GEO = new THREE.SphereGeometry(0.28, 20, 14);

// ───────────────────────── весь мир ─────────────────────────
const World: React.FC<{ frame: number }> = ({ frame }) => {
  const mood = moodAt(frame);
  const cam = camAt(frame);
  const pet = smooth(rawPetrov, frame);
  const o1 = smooth((ff) => rawOff(ff, -1.15, 2, true), frame);
  const o2 = smooth((ff) => rawOff(ff, 1.15, 5, false), frame);
  return (
    <>
      <Cam pos={cam.pos} target={cam.target} />
      <color attach="background" args={[mood.bg]} />
      <Post focus={cam.focus} aperture={cam.aperture} bloom={mood.bloom} />
      <hemisphereLight args={[mood.hemiSky, mood.hemiGround, mood.hemiI]} />
      <directionalLight
        position={mood.sunPos}
        intensity={mood.sunI}
        color={mood.sun}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-8}
        shadow-camera-right={8}
        shadow-camera-top={8}
        shadow-camera-bottom={-8}
        shadow-camera-near={1}
        shadow-camera-far={40}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      />
      <Bunker frame={frame} mood={mood} />
      <Hero look={LOOK_O1} st={o1} cam={cam.pos} tint={mood.tint} />
      <Hero look={LOOK_O2} st={o2} cam={cam.pos} tint={mood.tint} />
      <Hero look={LOOK_PET} st={pet} cam={cam.pos} tint={mood.tint} />
    </>
  );
};
const Cam: React.FC<{ pos: V3; target: V3 }> = ({ pos, target }) => {
  const { camera } = useThree();
  camera.position.set(...pos);
  camera.lookAt(...target);
  return null;
};
// ───────────────────────── киношная обработка: глубина резкости, свечение ─────────────────────────
// Своя глубина резкости по настоящей глубине кадра: фон за героями мягко размывается, сами герои
// не растекаются по фону (точка берёт соседа, только если тот сам размыт на это расстояние).
const DofShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    near: { value: 0.1 },
    far: { value: 400 },
    focus: { value: 8 },
    aperture: { value: 4 },
    maxblur: { value: 16 },
    res: { value: new THREE.Vector2(1080, 1920) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    #include <packing>
    uniform sampler2D tDiffuse; uniform sampler2D tDepth;
    uniform float near; uniform float far; uniform float focus; uniform float aperture; uniform float maxblur; uniform vec2 res;
    varying vec2 vUv;
    float dist(vec2 uv){ return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, near, far); }
    float coc(float z){ return min(maxblur, aperture * abs(z - focus) / max(z, 0.001)); }
    void main(){
      vec4 base = texture2D(tDiffuse, vUv);
      float c = coc(dist(vUv));
      if (c < 0.6) { gl_FragColor = base; return; }
      vec4 acc = base; float wsum = 1.0;
      for (int i = 0; i < 48; i++) {
        float fi = float(i) + 0.5;
        float r = sqrt(fi / 48.0) * c;
        float a = fi * 2.39996323;
        vec2 uv = vUv + vec2(cos(a), sin(a)) * r / res;
        float w = smoothstep(r - 1.5, r + 0.5, coc(dist(uv)));
        acc += texture2D(tDiffuse, uv) * w; wsum += w;
      }
      gl_FragColor = acc / wsum;
    }`,
};
const Post: React.FC<{ focus: number; aperture: number; bloom: number }> = ({ focus, aperture, bloom }) => {
  const { gl, scene, camera } = useThree();
  const p = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(1080, 1920, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1080, 1920) });
    const comp = new EffectComposer(gl, rt);
    comp.addPass(new RenderPass(scene, camera));
    const dof = new ShaderPass(DofShader);
    comp.addPass(dof);
    const bl = new UnrealBloomPass(new THREE.Vector2(1080, 1920), 0.2, 0.55, 0.86);
    comp.addPass(bl);
    comp.addPass(new OutputPass());
    return { comp, dof, bl };
  }, [gl, scene, camera]);
  useFrame(() => {
    const cam = camera as THREE.PerspectiveCamera;
    p.dof.uniforms.tDepth.value = p.comp.readBuffer.depthTexture;
    p.dof.uniforms.near.value = cam.near;
    p.dof.uniforms.far.value = cam.far;
    p.dof.uniforms.focus.value = focus;
    p.dof.uniforms.aperture.value = aperture;
    p.bl.strength = bloom;
    p.comp.render();
  }, 1);
  return null;
};

// ───────────────────────── субтитры и вспышки ─────────────────────────
const OUTLINE = [6, 10, 14].flatMap((r) => Array.from({ length: 24 }, (_, i) => `${(Math.cos((i / 24) * Math.PI * 2) * r).toFixed(1)}px ${(Math.sin((i / 24) * Math.PI * 2) * r).toFixed(1)}px 0 ${INK}`)).join(", ");
const Captions: React.FC<{ frame: number }> = ({ frame }) => {
  const ch = CHUNKS.find((c) => frame >= c.from && frame < c.to);
  if (!ch) return null;
  const s = spring({ frame: frame - ch.from, fps: 30, config: { damping: 11, stiffness: 240 } });
  // длинное слово не должно упираться в край кадра (с запасом на отскок пружины)
  const longest = Math.max(...ch.words.map((w) => w.length));
  const fontSize = Math.min(100, Math.floor(900 / (longest * 0.66)));
  const style: React.CSSProperties = {
    position: "absolute",
    left: 50,
    right: 50,
    top: 150,
    textAlign: "center",
    fontFamily,
    fontWeight: 900,
    fontSize,
    lineHeight: 1.08,
    transform: `scale(${0.72 + 0.28 * s})`,
  };
  const words = (stroke: boolean) =>
    ch.words.map((w, i) => (
      <span key={i} style={{ color: stroke ? INK : KEYS.has(norm(w)) ? "#ffd23f" : "#ffffff" }}>
        {w}
        {i < ch.words.length - 1 ? " " : ""}
      </span>
    ));
  return (
    <>
      <div style={{ ...style, color: INK, textShadow: OUTLINE }}>{words(true)}</div>
      <div style={{ ...style, textShadow: "0 8px 0 rgba(21,17,15,0.35)" }}>{words(false)}</div>
    </>
  );
};
const flashAt = (f: number) => Math.max(0, ...[S[2] + 40, S[4]].map((s) => (f >= s && f < s + 10 ? 0.85 * (1 - (f - s) / 10) : 0)));

export const Petrov: React.FC = () => {
  const vf = useCurrentFrame();
  const frame = sceneFrame(vf);
  const mood = moodAt(frame);
  return (
    <AbsoluteFill style={{ background: mood.bg }}>
      <ThreeCanvas width={1080} height={1920} shadows flat dpr={1} camera={{ fov: 50, near: 0.1, far: 400, position: [0, 3, 12] }} gl={{ antialias: false, alpha: false }}>
        <World frame={frame} />
      </ThreeCanvas>
      <AbsoluteFill style={{ background: "radial-gradient(ellipse 75% 60% at 50% 48%, rgba(0,0,0,0) 62%, rgba(10,6,20,0.38) 100%)" }} />
      <Captions frame={vf} />
      <AbsoluteFill style={{ background: "#ffffff", opacity: flashAt(frame) }} />
      <Audio src={staticFile("zvuk.mp3")} />
    </AbsoluteFill>
  );
};
