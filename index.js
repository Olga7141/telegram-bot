require("dotenv").config();
process.env.TZ = "Europe/Moscow";

const TelegramBot = require("node-telegram-bot-api");
const schedule = require("node-schedule");

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHANNEL_ID = process.env.CHANNEL_ID;

if (!TELEGRAM_BOT_TOKEN || !CHANNEL_ID) {
  console.error("❌ Нужны TELEGRAM_BOT_TOKEN и CHANNEL_ID");
  process.exit(1);
}

const bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });

function sendMessageToChannel(text) {
  bot.sendMessage(CHANNEL_ID, text)
    .then(() => console.log(`📤 Отправлено сообщение: ${text}`))
    .catch((err) => console.error("Ошибка отправки:", err.message));
}

// Утреннее сообщение
schedule.scheduleJob("0 8 * * *", () => {
  sendMessageToChannel("🌞 Доброе утро! Пусть день будет ярким и продуктивным!");
});

// Вечернее сообщение
schedule.scheduleJob("0 20 * * *", () => {
  sendMessageToChannel("🌙 Спокойного вечера! Поблагодари себя за всё, что сделано.");
});

// Пробное сообщение по команде
bot.onText(/\/ping/, (msg) => {
  bot.sendMessage(msg.chat.id, "✅ Бот работает (Render)");
});

console.log("🤖 Бот запущен. Ждём 08:00 и 20:00...");
