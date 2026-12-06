// Мультик «Эму»: плоские нарисованные герои в 3D-Париже, всё кодом (three.js внутри Remotion).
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
// Мультик «Эму»: подполковник, не поверивший компьютеру (26.09.1983). Сцена расписана по плановым кадрам фраз.
const TEXTS = [
  "Австралийская армия однажды проиграла войну птицам.",
  "Западная Австралия, тысяча девятьсот тридцать второй год. Тысячи эму топчут поля фермеров. Фермеры просят помощи у армии.",
  "Присылают солдат с двумя пулемётами и десятью тысячами патронов. Воевать с птицами? Смешно.",
  "Но почему не получилось?",
  "Понимаешь, эму не стояли строем. Они разбегались мелкими группами и исчезали в кустах.",
  "По отчёту майора Мередита, убили девятьсот восемьдесят шесть птиц. На каждую ушло около десяти патронов. Зато солдаты не пострадали.",
  "Эму, кстати, об этом отчёте так и не узнали.",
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

export const EMU_DUR = Math.ceil(VOICE_END + 34);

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

const KEYS = new Set(["птицам.", "эму", "смешно.", "поверил?", "получилось?", "разбегались", "кустах.", "девятьсот", "пострадали.", "не", "узнали.", "войну"].map((s) => s.toLowerCase().replace(/[.,:?!]/g, "")));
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
type Mood = { skyTop: string; skyBot: string; hemiSky: string; hemiGround: string; hemiI: number; sun: string; sunI: number; sunPos: V3; tint: string; bloom: number };
const DAY: Mood = { skyTop: "#2f97ff", skyBot: "#ffeab8", hemiSky: "#fff3d0", hemiGround: "#b08a50", hemiI: 1.45, sun: "#fff0c8", sunI: 2.2, sunPos: [10, 18, 12], tint: "#ffffff", bloom: 0.18 };
const COLD: Mood = { skyTop: "#1f2f5c", skyBot: "#8a9cc4", hemiSky: "#a9bdf0", hemiGround: "#4a4a62", hemiI: 0.9, sun: "#9fb4ff", sunI: 0.8, sunPos: [-6, 14, 12], tint: "#b9c6ee", bloom: 0.35 };
const GOLD: Mood = { skyTop: "#ff7a4a", skyBot: "#ffd28a", hemiSky: "#ffd9a8", hemiGround: "#8a5a38", hemiI: 1.35, sun: "#ffa868", sunI: 2.1, sunPos: [-14, 8, 8], tint: "#ffd9b8", bloom: 0.45 };
const MOODS: [number, Mood][] = [
  [0, DAY], [S[3] - 6, DAY], [S[3] + 6, COLD], [E[3] + 4, COLD], [S[4] + 25, DAY], [S[6] - 15, DAY], [S[6] + 35, GOLD], [E[6] + 60, GOLD],
];
const lerpMood = (a: Mood, b: Mood, t: number): Mood => {
  const c = (x: string, y: string) => "#" + new THREE.Color(x).lerp(new THREE.Color(y), t).getHexString();
  const n = (x: number, y: number) => x + (y - x) * t;
  return {
    skyTop: c(a.skyTop, b.skyTop), skyBot: c(a.skyBot, b.skyBot), hemiSky: c(a.hemiSky, b.hemiSky), hemiGround: c(a.hemiGround, b.hemiGround),
    hemiI: n(a.hemiI, b.hemiI), sun: c(a.sun, b.sun), sunI: n(a.sunI, b.sunI),
    sunPos: [n(a.sunPos[0], b.sunPos[0]), n(a.sunPos[1], b.sunPos[1]), n(a.sunPos[2], b.sunPos[2])], tint: c(a.tint, b.tint), bloom: n(a.bloom, b.bloom),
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
  [0, [0.1, 2.2, 5.8], [0.2, 2.3, 0], 4.3, 3],
  [S[1] - 5, [0.3, 2.6, 7.0], [0.3, 2.7, 0], 5.5, 3],
  [S[1] + 25, [0, 3.0, 9.2], [0, 2.0, -4], 7.7, 2],
  [S[1] + 110, [-0.4, 2.6, 8.0], [0, 2.2, -2], 6.4, 2.5],
  [S[2] - 20, [0, 2.4, 7.0], [0, 2.4, 0], 5.8, 3.5],
  [S[2] + 50, [0, 2.3, 6.3], [0, 2.4, 0], 5, 4],
  [S[3], [0, 1.95, 4.2], [0, 1.95, 0], 2.7, 7],
  [E[3] + 6, [0.05, 1.95, 3.9], [0, 1.95, 0], 2.6, 8],
  [S[4] + 12, [0, 2.8, 8.5], [0, 2.3, -4], 7, 2.5],
  [S[4] + 95, [0.5, 3.0, 9.5], [0, 2.2, -6], 8, 2],
  [S[5], [0, 2.3, 6.8], [0, 2.3, 0], 5.4, 3.5],
  [S[5] + 100, [0, 2.2, 6.0], [0, 2.3, 0], 4.6, 4],
  [S[6] - 10, [0, 2.5, 7.4], [0, 2.3, 0], 5.8, 3.5],
  [S[6] + 45, [0.2, 2.6, 7.6], [0.2, 2.4, 0], 6.4, 4],
  [E[6] + 60, [0.2, 2.7, 8.0], [0.2, 2.4, 0], 7, 3],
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

// ───────────────────────── герои «Эму» ─────────────────────────
const LOOK_MAJ: Look = { id: "MAJ", coat: "#8c7b45", pants: "#5e5a3a", skin: "#ffd0a6", hair: "#3a2a20", shoe: "#1b1716", hat: "cap", hatColor: "#7b6c3a", mustache: true, tie: "#5a2a22" };
const LOOK_S1: Look = { id: "S1", coat: "#a39455", pants: "#6d6a45", skin: "#f3c193", hair: "#3d2a1c", shoe: "#1b1716", hat: "cap", hatColor: "#8f8a50" };
const LOOK_S2: Look = { id: "S2", coat: "#9c8f50", pants: "#6a6540", skin: "#e8b48a", hair: "#7a4a2a", shoe: "#1b1716", hat: "cap", hatColor: "#857c48", beard: true };
const LOOK_FARM: Look = { id: "FARM", coat: "#3f6aa0", pants: "#6b4a33", skin: "#f0b88e", hair: "#6b3f22", shoe: "#3a2418", hat: "bowler", hatColor: "#d9b36a", round: true, nose: "#ff9f8a" };
const CHEEKS_L: Hand = [166, 402, -1];
const CHEEKS_R: Hand = [346, 402, 1];
const inPh = (f: number, i: number, a = 0, b = 0) => between(f, S[i] + a, E[i] + 5 + b);
// военные уходят на время «поля» (фраза 1) и возвращаются в фразе 2
const armyAway = (f: number) => f >= S[1] - 5 && f < S[2] - 40;
const armyX = (f: number, x: number) => (f < S[2] ? x : K(f, [[S[2] - 40, x * 3.2], [S[2] - 2, x]]));
const armyWalk = (f: number) => f >= S[2] - 40 && f < S[2];
const rawMajor: Raw = (f) => {
  if (armyAway(f)) return null;
  let pose: Pose = { face: "neutral", open: 0, hL: mir(R.clasp), hR: R.clasp, walk: armyWalk(f) ? walkPhase(f, 13, 0) : null, tilt: 0, blink: blinkAt(f, 1) };
  let wob = 0;
  let bob = armyWalk(f) ? Math.abs(Math.sin(walkPhase(f, 13))) * 0.05 : idleBob(f, 0);
  let sy = 1;
  let lean = 0;
  if (inPh(f, 0)) pose = { ...pose, face: "shock", hL: CHEEKS_L, hR: CHEEKS_R };
  if (inPh(f, 2)) pose = { ...pose, face: "sly", hL: mir(R.rest), hR: R.point, tilt: -0.05 };
  if (inPh(f, 2, 70)) {
    pose = { ...pose, face: "laugh", open: 0.55 + 0.45 * Math.abs(Math.sin(f / 3)), hL: mir(R.belly), hR: R.belly, tilt: -0.08 };
    bob = Math.abs(Math.sin(f / 4)) * 0.09;
    sy = 1 + 0.035 * Math.sin(f / 2);
    lean = 0.07 * Math.sin(f / 6);
    wob = 0.05 * Math.sin(f / 4);
  }
  if (inPh(f, 3)) pose = { ...pose, face: "think", hL: mir(R.cross), hR: [272, 500, 1], tilt: 0.13 };
  if (inPh(f, 4)) {
    pose = { ...pose, face: "run", hL: mir(R.up), hR: R.up, tilt: 0.05 * Math.sin(f / 4) };
    bob = Math.abs(Math.sin(f / 3)) * 0.1;
    lean = 0.08 * Math.sin(f / 5);
  }
  if (inPh(f, 5)) pose = { ...pose, face: "shame", hL: mir(R.clasp), hR: R.clasp, tilt: 0.1 };
  if (inPh(f, 5, 120)) pose = { ...pose, face: "sly", hL: mir(R.rest), hR: R.offer, tilt: -0.06 };
  if (inPh(f, 6)) pose = { ...pose, face: "shock", hL: CHEEKS_L, hR: CHEEKS_R, tilt: 0 };
  return { x: armyX(f, 0) + K(f, [[S[6] - 10, 0], [S[6] + 20, -1.0]]), z: 1.5, pose, bob, sy, lean, wob, swing: armyWalk(f) ? 0.7 : 0 };
};
const rawSoldier = (f: number, x: number, phase: number, left: boolean): ReturnType<Raw> => {
  if (armyAway(f)) return null;
  let pose: Pose = { face: "neutral", open: 0, hL: mir(R.rest), hR: R.rest, iL: left ? "cane" : null, iR: !left ? "cane" : null, walk: armyWalk(f) ? walkPhase(f, 13, phase) : null, tilt: left ? 0.04 : -0.04, blink: blinkAt(f, phase) };
  let bob = armyWalk(f) ? Math.abs(Math.sin(walkPhase(f, 13, phase))) * 0.05 : idleBob(f, phase * 3, 0.02);
  let lean = 0;
  let sy = 1;
  let wob = 0;
  if (inPh(f, 0)) pose = { ...pose, face: "shock", tilt: 0 };
  if (inPh(f, 2, 60)) {
    pose = { ...pose, face: "laugh", open: 0.55 + 0.45 * Math.abs(Math.sin((f + phase) / 3)), hL: mir(R.belly), hR: R.belly, iL: null, iR: null, tilt: -0.08 };
    bob = Math.abs(Math.sin((f + phase) / 4)) * 0.08;
    sy = 1 + 0.03 * Math.sin((f + phase) / 2);
    wob = 0.05 * Math.sin((f + phase) / 4);
  }
  if (inPh(f, 3)) pose = { ...pose, face: "think", tilt: left ? 0.08 : -0.08 };
  if (inPh(f, 4)) {
    pose = { ...pose, face: "run", hL: mir(R.up), hR: R.up, iL: null, iR: null, tilt: left ? -0.06 : 0.06 };
    bob = Math.abs(Math.sin((f + phase * 4) / 3)) * 0.12;
    lean = 0.09 * Math.sin((f + phase * 5) / 5);
  }
  if (inPh(f, 5)) pose = { ...pose, face: "shame", hL: mir(R.clasp), hR: R.clasp, iL: null, iR: null, tilt: 0.1 };
  if (inPh(f, 5, 140)) pose = { ...pose, face: "happy", tilt: 0 };
  if (inPh(f, 6)) pose = { ...pose, face: "shock", hL: CHEEKS_L, hR: CHEEKS_R, iL: null, iR: null, tilt: 0 };
  return { x: armyX(f, x), z: 0.7, pose, bob, flip: !left, sy, lean, wob, swing: armyWalk(f) ? 0.7 : 0 };
};
const rawFarmer: Raw = (f) => {
  if (!between(f, S[1] - 5, S[2] - 38)) return null;
  const k = f - S[1];
  const pose: Pose = { face: "shock", open: 0.3 + 0.3 * Math.abs(Math.sin(f / 3)), hL: mir(R.up), hR: R.up, walk: null, tilt: 0.08 * Math.sin(f / 5), blink: blinkAt(f, 3) };
  return { x: -0.8, z: 1.7, pose, bob: Math.abs(Math.sin(f / 4)) * 0.07, lean: 0.07 * Math.sin(k / 6), wob: 0.03 * Math.sin(f / 5) };
};

// ───────────────────────── эму: плоские птицы на холсте ─────────────────────────
const EMU_W = 520;
const EMU_H = 560;
const emuCache = new Map<string, THREE.CanvasTexture>();
const emuTex = (ph: number, beak: number, hat: number, blink: number, neck: number) => {
  const key = `${ph}|${beak}|${hat}|${blink}|${neck}`;
  const hit = emuCache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(EMU_W * 2, EMU_H * 2);
  g.scale(2, 2);
  g.lineJoin = "round";
  g.lineCap = "round";
  const fillStroke = (fill: string, lw = 12) => {
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = lw;
    g.stroke();
  };
  const limb = (pts: [number, number][], w: number, color: string) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
    g.strokeStyle = INK;
    g.lineWidth = w + 12;
    g.stroke();
    g.strokeStyle = color;
    g.lineWidth = w;
    g.stroke();
  };
  const a = (ph / 8) * Math.PI * 2;
  const footL: [number, number] = [190 + Math.sin(a) * 62, 538 - Math.max(0, Math.cos(a)) * 40];
  const footR: [number, number] = [250 - Math.sin(a) * 62, 538 - Math.max(0, -Math.cos(a)) * 40];
  const leg = (hip: [number, number], foot: [number, number]) => {
    const mid: [number, number] = [(hip[0] + foot[0]) / 2 - 22, (hip[1] + foot[1]) / 2];
    limb([hip, mid, foot], 16, "#d6c4a0");
    limb([foot, [foot[0] + 34, foot[1] + 2]], 14, "#d6c4a0");
  };
  leg([185, 420], footL);
  leg([245, 425], footR);
  // хвост и тело
  g.beginPath();
  g.ellipse(100, 330, 78, 62, -0.3, 0, Math.PI * 2);
  fillStroke("#6e5238");
  g.beginPath();
  g.ellipse(215, 345, 150, 110, 0, 0, Math.PI * 2);
  fillStroke("#8f6e4c");
  g.strokeStyle = "#6e5238";
  g.lineWidth = 7;
  for (let i = 0; i < 16; i++) {
    const x = 110 + (i % 8) * 28;
    const y = 290 + Math.floor(i / 8) * 48 + (i % 3) * 8;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + 12, y + 12, x + 4, y + 26);
    g.stroke();
  }
  // шея и голова
  const hx = 372 + neck * 22;
  g.beginPath();
  g.moveTo(300, 300);
  g.quadraticCurveTo(358 + neck * 10, 210, hx, 130);
  g.strokeStyle = INK;
  g.lineWidth = 56;
  g.stroke();
  g.strokeStyle = "#a9b4b5";
  g.lineWidth = 40;
  g.stroke();
  g.beginPath();
  g.ellipse(hx, 100, 46, 36, 0, 0, Math.PI * 2);
  fillStroke("#a9b4b5");
  // клюв
  g.beginPath();
  if (beak) {
    g.moveTo(hx + 30, 92);
    g.lineTo(hx + 92, 84);
    g.lineTo(hx + 34, 104);
    g.closePath();
    fillStroke("#e3b04a", 9);
    g.beginPath();
    g.moveTo(hx + 34, 106);
    g.lineTo(hx + 86, 128);
    g.lineTo(hx + 28, 118);
    g.closePath();
    fillStroke("#e3b04a", 9);
  } else {
    g.moveTo(hx + 30, 90);
    g.lineTo(hx + 96, 108);
    g.lineTo(hx + 30, 122);
    g.closePath();
    fillStroke("#e3b04a", 9);
  }
  // глаз
  if (blink) {
    g.strokeStyle = INK;
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(hx + 2, 92);
    g.lineTo(hx + 32, 92);
    g.stroke();
  } else {
    g.beginPath();
    g.arc(hx + 16, 90, 17, 0, Math.PI * 2);
    fillStroke("#ffffff", 7);
    g.fillStyle = INK;
    g.beginPath();
    g.arc(hx + 20, 91, 7.5, 0, Math.PI * 2);
    g.fill();
  }
  if (hat) {
    g.beginPath();
    g.ellipse(hx - 2, 66, 44, 22, -0.1, Math.PI, Math.PI * 2);
    fillStroke("#7b6c3a", 9);
    g.beginPath();
    g.ellipse(hx + 24, 68, 36, 9, 0, 0, Math.PI * 2);
    fillStroke("#6a5c30", 8);
  } else {
    g.strokeStyle = INK;
    g.lineWidth = 7;
    for (const dx of [-14, 0, 14]) {
      g.beginPath();
      g.moveTo(hx + dx, 66);
      g.lineTo(hx + dx - 6, 42 + Math.abs(dx) * 0.4);
      g.stroke();
    }
  }
  const t = tex(c);
  emuCache.set(key, t);
  return t;
};
const emuGeo = new THREE.PlaneGeometry(2.7, 2.9);
emuGeo.translate(0, 1.45, 0);
type EmuS = { x: number; z: number; s: number; flip: boolean; ph: number; beak: number; hat: number; blink: number; neck: number; bob: number };
const EmuBill: React.FC<{ e: EmuS; cam: V3; tint: string }> = ({ e, cam, tint }) => {
  const map = emuTex(e.ph, e.beak, e.hat, e.blink, e.neck);
  const yaw = Math.atan2(cam[0] - e.x, cam[2] - e.z);
  return (
    <group position={[e.x, 0, e.z]}>
      <group rotation={[0, yaw, 0]}>
        <group position={[0, e.bob, 0]} scale={[(e.flip ? -1 : 1) * e.s, e.s, 1]}>
          <mesh geometry={emuGeo} castShadow>
            <meshBasicMaterial map={map} color={tint} transparent alphaTest={0.35} side={THREE.DoubleSide} toneMapped={false} />
          </mesh>
        </group>
      </group>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={e.s * 1.3}>
        <planeGeometry args={[1.4, 0.7]} />
        <meshBasicMaterial map={blobTex} transparent depthWrite={false} />
      </mesh>
    </group>
  );
};
// накопленная «беготня»: 0 — прогулка, 1 — паника (фраза 4)
const RUNAMT = (f: number) => K(f, [[S[4], 0], [S[4] + 10, 1], [S[4] + 110, 1], [S[4] + 135, 0]]);
const RUNCUM: number[] = (() => {
  const out = [0];
  for (let i = 1; i < 2400; i++) out.push(out[i - 1] + RUNAMT(i));
  return out;
})();
const wrap = (x: number, lo: number, hi: number) => lo + ((((x - lo) % (hi - lo)) + (hi - lo)) % (hi - lo));
const FLOCK = Array.from({ length: 18 }, (_, i) => ({
  x0: -12 + random(`ex${i}`) * 24,
  z0: -2.5 - random(`ez${i}`) * 12,
  dir: random(`ed${i}`) > 0.5 ? 1 : -1,
  sp: 0.025 + random(`es${i}`) * 0.03,
  ph: random(`ep${i}`) * 8,
  s: 0.85 + random(`ez${i}`) * 0.3,
}));
const flockAt = (f: number, cam: V3): EmuS[] => {
  const cum = RUNCUM[Math.min(2399, Math.max(0, Math.round(f)))];
  const flee = K(f, [[S[4], 0], [S[4] + 125, -5], [S[6], -5]]);
  return FLOCK.map((e) => {
    const x = wrap(e.x0 + e.dir * (e.sp * f + 0.2 * cum), -15, 15);
    const z = e.z0 + flee * (0.6 + 0.4 * (e.ph / 8));
    const ang = e.ph + f * 0.12 + cum * 0.33;
    const ph = Math.round(((ang % 8) + 8) % 8) % 8;
    return { x, z, s: e.s, flip: e.dir < 0, ph, beak: 0, hat: 0, blink: (Math.floor(f / 3 + e.ph * 7) % 29) === 0 ? 1 : 0, neck: Math.round(Math.sin(f / 18 + e.ph) * 2) / 2, bob: Math.abs(Math.sin(ang * 2)) * 0.08 * (0.4 + RUNAMT(f)) };
  }).filter((e) => Math.abs(e.z - cam[2]) > 0.5);
};
// главный эму: в первом кадре за спиной майора, в конце выходит на передний план в шляпе майора
const starAt = (f: number): EmuS => {
  const x = K(f, [[0, 0.1], [S[1] - 10, 0.1], [S[1] + 45, 10], [S[6] - 30, 6], [S[6] + 25, 0.6]]);
  const z = K(f, [[0, -0.7], [S[1] + 45, -0.7], [S[6] - 30, -1], [S[6] + 25, 0.9]]);
  const walking = between(f, S[1] - 10, S[1] + 45) || between(f, S[6] - 30, S[6] + 25);
  const ph = walking ? Math.round(((f * 0.15) % 8 + 8) % 8) % 8 : 0;
  return {
    x, z, s: f > S[1] + 100 ? 1.12 : 1.3,
    flip: between(f, S[6] - 30, S[6] + 25),
    ph, beak: inPh(f, 0, 30) ? 1 : 0, hat: f > S[6] + 40 ? 1 : 0,
    blink: Math.floor(f / 3) % 31 === 0 ? 1 : 0,
    neck: Math.round(Math.sin(f / 15) * 2) / 2,
    bob: walking ? Math.abs(Math.sin(f * 0.3)) * 0.07 : 0,
  };
};

// ───────────────────────── мир: поле, деревья, забор, грузовик ─────────────────────────
const wheatTex = () => {
  const [c, g] = canvas(256, 256);
  g.fillStyle = "#e0b04a";
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 420; i++) {
    const x = random(`wx${i}`) * 256;
    const y = random(`wy${i}`) * 256;
    g.strokeStyle = i % 3 === 0 ? "#f3d072" : "#c68c2a";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + 1.5, y - 10 - random(`wl${i}`) * 8);
    g.stroke();
  }
  return tex(c, [110, 110]);
};
const sunGlowTex = () => {
  const [c, g] = canvas(256, 256);
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, "rgba(255,250,210,1)");
  gr.addColorStop(0.2, "rgba(255,230,150,0.75)");
  gr.addColorStop(1, "rgba(255,200,100,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 256);
  return tex(c);
};
const TRUNK = new THREE.CylinderGeometry(0.14, 0.2, 3.2, 12);
const CROWN = new THREE.SphereGeometry(1, 18, 14);
const GumTree: React.FC<{ x: number; z: number; s: number }> = ({ x, z, s }) => (
  <group position={[x, 0, z]} scale={s}>
    <InkMesh geo={TRUNK} position={[0, 1.6, 0]} color="#efe3c4" />
    <InkMesh geo={CROWN} position={[0, 3.6, 0]} color="#7a9340" t={0.07} />
    <InkMesh geo={CROWN} position={[0.9, 3.1, 0.2]} color="#8aa34b" t={0.07} />
    <InkMesh geo={CROWN} position={[-0.9, 3.0, -0.1]} color="#6e8636" t={0.07} />
  </group>
);
const BUSH = new THREE.SphereGeometry(0.7, 14, 10);
const WHEEL = new THREE.CylinderGeometry(0.46, 0.46, 0.3, 18);
const BARREL = new THREE.CylinderGeometry(0.07, 0.07, 1.5, 10);
const Truck: React.FC<{ x: number; z: number }> = ({ x, z }) => (
  <group position={[x, 0, z]} rotation={[0, 0.25, 0]}>
    <InkBox size={[3.2, 0.5, 1.5]} position={[0, 0.85, 0]} color="#8a8450" />
    <InkBox size={[1.0, 1.0, 1.4]} position={[-1.4, 1.6, 0]} color="#7f7a48" />
    <InkBox size={[1.9, 0.5, 1.5]} position={[0.5, 1.35, 0]} color="#9b9560" />
    {[-1.1, 1.1].map((wx) => (
      <InkMesh key={wx} geo={WHEEL} position={[wx, 0.46, 0.78]} rotation={[Math.PI / 2, 0, 0]} color="#2b2825" t={0.04} />
    ))}
    {/* пулемёт Льюиса на кузове */}
    <InkBox size={[0.22, 0.7, 0.22]} position={[0.5, 1.95, 0]} color="#3a3835" t={0.03} />
    <InkMesh geo={BARREL} position={[-0.2, 2.35, 0]} rotation={[0, 0, Math.PI / 2 + 0.12]} color="#3a3835" t={0.03} />
    <InkBox size={[0.5, 0.3, 0.3]} position={[0.55, 2.4, 0]} color="#3a3835" t={0.03} />
  </group>
);
const Fence: React.FC = () => (
  <group position={[0, 0, -7.5]}>
    {Array.from({ length: 19 }, (_, i) => (
      <InkBox key={i} size={[0.14, 1.1, 0.14]} position={[-13.5 + i * 1.5, 0.55, 0]} color="#b99a6a" t={0.03} shadow={false} />
    ))}
    <InkBox size={[27, 0.1, 0.08]} position={[0, 0.9, 0]} color="#b99a6a" t={0.025} shadow={false} />
    <InkBox size={[27, 0.1, 0.08]} position={[0, 0.5, 0]} color="#b99a6a" t={0.025} shadow={false} />
  </group>
);
const TREES: [number, number, number][] = [[-5.5, -11, 1], [4.8, -13, 1.15], [-9, -17, 1.2], [8.5, -20, 1], [-3.5, -24, 1.1], [11, -9, 0.95], [-12, -10, 1.1], [1.5, -30, 1.3], [-7, -34, 1.2], [6, -38, 1.2]];
const BUSHES: [number, number][] = [[-3, -5], [3.5, -6], [-6.5, -8], [6.5, -9.5], [0.5, -10], [-9, -13], [9, -15], [-2, -16]];
const Bush: React.FC<{ x: number; z: number }> = ({ x, z }) => (
  <group position={[x, 0.4, z]} scale={[1.4, 0.8, 1]}>
    <InkMesh geo={BUSH} position={[0, 0, 0]} color="#6f8236" t={0.06} />
  </group>
);

const Sky: React.FC<{ mood: Mood }> = ({ mood }) => {
  const { scene } = useThree();
  const sky = useMemo(() => {
    const [c, g] = canvas(256, 512);
    return { g, t: tex(c) };
  }, []);
  const gr = sky.g.createLinearGradient(0, 0, 0, 512);
  gr.addColorStop(0, mood.skyTop);
  gr.addColorStop(0.6, mood.skyBot);
  gr.addColorStop(1, mood.skyBot);
  sky.g.fillStyle = gr;
  sky.g.fillRect(0, 0, 256, 512);
  sky.t.needsUpdate = true;
  scene.background = sky.t;
  return null;
};

const World: React.FC<{ frame: number }> = ({ frame }) => {
  const mood = moodAt(frame);
  const cam = camAt(frame);
  const wheat = useMemo(() => wheatTex(), []);
  const glow = useMemo(() => sunGlowTex(), []);
  const maj = smooth(rawMajor, frame);
  const s1 = smooth((ff) => rawSoldier(ff, -1.45, 2, true), frame);
  const s2 = smooth((ff) => rawSoldier(ff, 1.45, 5, false), frame);
  const farm = smooth(rawFarmer, frame);
  const emus = flockAt(frame, cam.pos);
  const star = starAt(frame);
  return (
    <>
      <Cam pos={cam.pos} target={cam.target} />
      <Sky mood={mood} />
      <Post focus={cam.focus} aperture={cam.aperture} bloom={mood.bloom} />
      <fog attach="fog" args={[mood.skyBot, 30, 160]} />
      <hemisphereLight args={[mood.hemiSky, mood.hemiGround, mood.hemiI]} />
      <directionalLight
        position={mood.sunPos}
        intensity={mood.sunI}
        color={mood.sun}
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-camera-left={-22}
        shadow-camera-right={22}
        shadow-camera-top={22}
        shadow-camera-bottom={-22}
        shadow-camera-near={1}
        shadow-camera-far={90}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      />
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[400, 400]} />
        <Toon map={wheat} />
      </mesh>
      {/* дальние холмы */}
      {[[-40, -90, 60, 11], [25, -100, 70, 14], [70, -85, 50, 9]].map(([x, z, w, h], i) => (
        <mesh key={i} position={[x, 0, z]} scale={[w, h, 18]}>
          <sphereGeometry args={[1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshToonMaterial color={i === 1 ? "#d28a4c" : "#c47b44"} gradientMap={GRAD} />
        </mesh>
      ))}
      <mesh position={[34, 30, -120]}>
        <planeGeometry args={[46, 46]} />
        <meshBasicMaterial map={glow} transparent blending={THREE.AdditiveBlending} depthWrite={false} fog={false} toneMapped={false} opacity={0.75} />
      </mesh>
      <Fence />
      {TREES.map(([x, z, s], i) => (
        <GumTree key={i} x={x} z={z} s={s} />
      ))}
      {BUSHES.map(([x, z], i) => (
        <Bush key={i} x={x} z={z} />
      ))}
      <Truck x={4.2} z={-3.4} />
      {emus.map((e, i) => (
        <EmuBill key={i} e={e} cam={cam.pos} tint={mood.tint} />
      ))}
      <EmuBill e={star} cam={cam.pos} tint={mood.tint} />
      <Hero look={LOOK_FARM} st={farm} cam={cam.pos} tint={mood.tint} />
      <Hero look={LOOK_S1} st={s1} cam={cam.pos} tint={mood.tint} />
      <Hero look={LOOK_S2} st={s2} cam={cam.pos} tint={mood.tint} />
      <Hero look={LOOK_MAJ} st={maj} cam={cam.pos} tint={mood.tint} />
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
const flashAt = (f: number) => Math.max(0, ...[S[3]].map((s) => (f >= s && f < s + 10 ? 0.85 * (1 - (f - s) / 10) : 0)));

export const Emu: React.FC = () => {
  const vf = useCurrentFrame();
  const frame = sceneFrame(vf);
  const mood = moodAt(frame);
  return (
    <AbsoluteFill style={{ background: mood.skyBot }}>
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
