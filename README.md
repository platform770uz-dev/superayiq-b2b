# SUPER AYIQ B2B — ish paneli / рабочая панель

## O'zbekcha

**Nima bu.** Haydovchi-menejerlar (B2B-vakillar) uchun Telegram Mini App: Farg'ona bo'ylab yangi ochilgan
bizneslar ro'yxati va xaritasi, tashrif va qo'ng'iroqlarni yozish, uchrashuvlar, bitimlar va ulush (komissiya),
shaxsiy statistika. Rahbar uchun: menejerlarni tasdiqlash/bloklash, bizneslarni biriktirish, to'lovni tasdiqlash,
jamoa natijalari va sozlamalar. Til — o'zbekcha (asosiy) va ruscha.

**Qanday ishlaydi.** Oddiy statik sahifa (HTML/CSS/JS, yig'ish bosqichi yo'q), GitHub Pages'da turadi va bot
ichidagi «Ish paneli» tugmasi orqali ochiladi. Ma'lumotlar Supabase funksiyasi `b2b-bot` orqali keladi
(`POST …/functions/v1/b2b-bot/api/<amal>`, sarlavha `x-telegram-init-data`). Kalit yoki parol bu yerda yo'q.
Telegram'dan tashqarida (namuna rejimisiz) sahifa faqat «Telegram orqali oching» deb ko'rsatadi va hech narsa yuklamaydi.

**Namuna rejimi (Telegram'siz ko'rish).** To'qilgan ma'lumotlar bilan (`mock.js`, «Namuna …», telefonlar
`+998 90 000 00 01` …):

| Manzil | Kim sifatida |
|---|---|
| `?mock` | menejer |
| `?mock=owner` | rahbar |
| `?mock=empty` | menejer, baza bo'sh |
| `?mock=pending`, `?mock=none`, `?mock=blocked` | kirish ekranlari |

Qo'shimcha: `&lang=ru` (til), `&theme=dark|light` (mavzu), `&offline` (internetsiz, saqlangan ro'yxat),
`&screen=list|business|map|meetings|deals|profile|managers|settings|add|filters|meeting|deal|visit` (ekranni darhol ochish).
Bot havolalari: `?tab=businesses|map|meetings|deals|profile|managers` va `&business=<id>` / `&meeting=<id>` / `&deal=<id>`.

Mahalliy ishga tushirish: `python -m http.server 8791 --bind 127.0.0.1 --directory app` → http://127.0.0.1:8791/?mock

## Русский

**Что это.** Telegram Mini App для менеджеров-водителей (B2B-представителей): список и карта недавно открывшихся
бизнесов Ферганы, запись визитов и звонков, встречи, сделки и доля (комиссия), личная статистика. Для руководителя:
подтверждение/блокировка менеджеров, назначение бизнесов, подтверждение оплаты, итоги команды и настройки.
Язык — узбекский (по умолчанию) и русский.

**Как устроено.** Статическая страница (HTML/CSS/JS без сборки) на GitHub Pages, открывается кнопкой «Ish paneli» в боте.
Данные — через функцию Supabase `b2b-bot` (`POST …/functions/v1/b2b-bot/api/<действие>`, заголовок
`x-telegram-init-data`). Ключей и паролей здесь нет. Вне Telegram (без демо-режима) страница показывает только
«Откройте через Telegram» и ничего не загружает.

**Демо-режим (просмотр без Telegram).** На выдуманных данных (`mock.js`, «Namuna …», телефоны `+998 90 000 00 01` …):
`?mock` — менеджер, `?mock=owner` — руководитель, `?mock=empty` — пустая база,
`?mock=pending|none|blocked` — экраны входа. Дополнительно: `&lang=ru`, `&theme=dark|light`, `&offline`,
`&screen=…` (сразу открыть экран). Ссылки из бота: `?tab=…` и `&business=<id>` / `&meeting=<id>` / `&deal=<id>`.

Локальный запуск: `python -m http.server 8791 --bind 127.0.0.1 --directory app` → http://127.0.0.1:8791/?mock

## Fayllar / Файлы

`index.html` · `styles.css` · `app.js` (ilova / приложение) · `i18n.js` (uz + ru matnlar / тексты) · `mock.js` (namuna API / демо-API) ·
`brand/` (SUPER AYIQ logotiplari / логотипы) · `supabase/` (server: migratsiya va funksiya / сервер: миграция и функция).
Xarita: Leaflet + OpenStreetMap (© OpenStreetMap). Telegram SDK: telegram-web-app.js.
