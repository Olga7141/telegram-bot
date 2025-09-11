require("dotenv").config();
process.env.TZ = "Europe/Moscow";

const fs = require("fs");
const path = require("path");
const express = require("express");
const schedule = require("node-schedule");
const TelegramBot = require("node-telegram-bot-api");
const OpenAI = require("openai");

// ---------- Конфиг ----------
const POST_KEY = process.env.POST_KEY || null;
const DISABLE_DAILY =
  String(process.env.DISABLE_DAILY || "false").toLowerCase() === "true";
const QUEUE_DAILY_TIME = process.env.QUEUE_DAILY_TIME || ""; // "HH:MM"
const USE_AI_IMAGES =
  String(process.env.USE_AI_IMAGES || "true").toLowerCase() === "true";

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_TOKEN;
const CHANNEL_ID = process.env.CHANNEL_ID;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const PEXELS_API_KEY = process.env.PEXELS_API_KEY || "";

if (!TELEGRAM_BOT_TOKEN || !CHANNEL_ID) {
  console.error("❌ Нужны TELEGRAM_TOKEN и CHANNEL_ID в переменных окружения.");
  process.exit(1);
}

// ---------- Инициализация ----------
const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

const bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });
const openai = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;

// ---------- Сообщения ----------
const M_START = ["Доброе утро!", "С добрым утром!", "Поехали!"];
const M_MID = ["Сделай шаг к цели.", "Фокус на важном.", "Ты можешь всё!"];
const M_END = ["Хорошего дня ☀️", "Ты справишься 💪"];

const E_START = ["Спокойного вечера.", "Пора выдохнуть."];
const E_MID = ["Отметь победы.", "Поблагодари себя."];
const E_END = ["Добрых снов 🌙", "Мягких мыслей 😴"];

const pick = (arr, i) => arr[i % arr.length];
const dayIndex = () => (new Date().getDate() - 1) % 30;
function fallbackText(isMorning, idx) {
  return isMorning
    ? `${pick(M_START, idx)} ${pick(M_MID, idx * 7)} ${pick(M_END, idx * 13)}`
    : `${pick(E_START, idx)} ${pick(E_MID, idx * 7)} ${pick(E_END, idx * 13)}`;
}

// ---------- Изображения ----------
function getSeason() {
  const m = new Date().getMonth() + 1;
  if (m === 12 || m <= 2) return "winter";
  if (m <= 5) return "spring";
  if (m <= 8) return "summer";
  return "autumn";
}
function buildImagePrompt(isMorning, theme) {
  const season = getSeason();
  const tod = isMorning ? "sunrise morning" : "golden hour evening";
  const mood = isMorning ? "bright, hopeful" : "warm, calming";
  const bans = season !== "winter" ? "no snow, no ice," : "";
  return `Minimalist nature photo, ${tod}, ${season}, ${mood}, ${theme}, ${bans} no text, no logo`;
}
function getFallbackImageUrl(isMorning, idx) {
  const season = getSeason();
  const tod = isMorning ? "sunrise,morning" : "evening,golden hour";
  return `https://source.unsplash.com/1024x1024/?${season},${tod}&sig=${idx}`;
}
async function fetchImageBuffer(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Image fetch failed: ${r.status}`);
  const ab = await r.arrayBuffer();
  return Buffer.from(ab);
}
async function generateImage(prompt) {
  if (!openai || !USE_AI_IMAGES) return null;
  try {
    const res = await openai.images.generate({
      model: "dall-e-3",
      prompt,
      n: 1,
      size: "1024x1024",
    });
    return res.data?.[0]?.url || null;
  } catch {
    return null;
  }
}
async function pexelsSearch(query) {
  if (!PEXELS_API_KEY) return null;
  try {
    const r = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=1`, {
      headers: { Authorization: PEXELS_API_KEY },
    });
    const j = await r.json();
    const p = j.photos?.[0];
    return p?.src?.large2x || p?.src?.original || null;
  } catch {
    return null;
  }
}

// ---------- AI Текст ----------
async function generateShortText(isMorning, theme, fb) {
  if (!openai) return fb;
  try {
    const r = await openai.chat.completions.create({
      model: "gpt-4o",
      messages: [
        {
          role: "system",
          content:
            "Сделай короткое мотивационное сообщение на русском (до 200 символов). Без пояснений.",
        },
        {
          role: "user",
          content: `${isMorning ? "Утро" : "Вечер"}: тема ${theme}`,
        },
      ],
    });
    return r.choices?.[0]?.message?.content?.trim() || fb;
  } catch {
    return fb;
  }
}

// ---------- Очередь ----------
const QUEUE_FILE = path.join(__dirname, "queue.json");
function loadQueue() {
  try {
    return fs.existsSync(QUEUE_FILE)
      ? JSON.parse(fs.readFileSync(QUEUE_FILE, "utf8"))
      : [];
  } catch {
    return [];
  }
}
function saveQueue(items) {
  try {
    fs.writeFileSync(QUEUE_FILE, JSON.stringify(items, null, 2), "utf8");
  } catch {}
}
let queue = loadQueue();
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

async function sendQueueItem(item) {
  try {
    if (item.image) {
      const buf = await fetchImageBuffer(item.image);
      await bot.sendPhoto(CHANNEL_ID, buf, { caption: item.text || "" });
    } else if (item.text) {
      await bot.sendMessage(CHANNEL_ID, item.text);
    }
    item.sent = true;
    item.sentAt = new Date().toISOString();
    saveQueue(queue);
  } catch (e) {
    console.error("Queue send error:", e.message);
  }
}
async function checkQueueTimed() {
  const now = Date.now();
  for (const item of queue) {
    if (item.sent || !item.time) continue;
    const t = new Date(item.time).getTime();
    if (!isNaN(t) && t <= now) await sendQueueItem(item);
  }
}
schedule.scheduleJob("* * * * *", checkQueueTimed); // раз в минуту

// ---------- Расписание ----------
async function sendScheduledPost(isMorning = true) {
  const idx = dayIndex();
  const theme = isMorning ? "inspiration" : "peace";
  const text = await generateShortText(isMorning, theme, fallbackText(isMorning, idx));

  let imageUrl = await generateImage(buildImagePrompt(isMorning, theme));
  if (!imageUrl) imageUrl = await pexelsSearch(`${getSeason()} ${isMorning ? "morning" : "evening"}`);
  if (!imageUrl) imageUrl = getFallbackImageUrl(isMorning, idx);

  try {
    const buf = await fetchImageBuffer(imageUrl);
    await bot.sendPhoto(CHANNEL_ID, buf, { caption: text });
  } catch {
    await bot.sendMessage(CHANNEL_ID, text);
  }
}
if (!DISABLE_DAILY) {
  schedule.scheduleJob("0 8 * * *", () => sendScheduledPost(true));
  schedule.scheduleJob("0 20 * * *", () => sendScheduledPost(false));
}
if (QUEUE_DAILY_TIME) {
  const [hh, mm] = QUEUE_DAILY_TIME.split(":").map(Number);
  if (!isNaN(hh) && !isNaN(mm)) {
    schedule.scheduleJob(`${mm} ${hh} * * *`, () => {
      const item = queue.find((x) => !x.sent && (!x.time || x.time === ""));
      if (item) sendQueueItem(item);
    });
  }
}

// ---------- API ----------
function guard(req, res) {
  const k = req.query.key || req.body.key || "";
  if (POST_KEY && k !== POST_KEY) {
    res.status(403).json({ ok: false, error: "forbidden" });
    return false;
  }
  return true;
}
app.get("/", (req, res) => res.send("💡 Telegram бот работает!"));
app.get("/ping", async (req, res) => {
  try {
    await bot.sendMessage(CHANNEL_ID, "✅ Бот подключён.");
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});
app.get("/post_morning", (req, res) => {
  sendScheduledPost(true);
  res.json({ ok: true, type: "morning" });
});
app.get("/post_evening", (req, res) => {
  sendScheduledPost(false);
  res.json({ ok: true, type: "evening" });
});
app.get("/queue/list", (req, res) => {
  if (!guard(req, res)) return;
  res.json({ ok: true, items: queue });
});
app.post("/queue/add", (req, res) => {
  if (!guard(req, res)) return;
  const { time, text, image } = req.body;
  const dt = time ? new Date(time) : null;
  const item = {
    id: uid(),
    time: dt && !isNaN(dt) ? dt.toISOString() : "",
    text: text || "",
    image: image || "",
    sent: false,
    createdAt: new Date().toISOString(),
  };
  queue.push(item);
  saveQueue(queue);
  res.json({ ok: true, item });
});
app.listen(PORT, () => {
  console.log("🚀 Сервер запущен на порту", PORT);
});
