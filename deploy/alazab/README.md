# تشغيل Alazab MCP Hub على mcp.alazab.com

النواة: MCPHub v1.4.2 (رخصة Apache 2.0) + صفحات العزب. التشغيل Node.js + PM2 بدون Docker.

## 1. التركيب

من داخل مجلد المشروع على السيرفر، بنفس المستخدم الذي يدير PM2:

```bash
# على سيرفر جديد فقط:
# sudo mkdir -p /mnt/mcp && sudo chown "$USER" /mnt/mcp
# git clone https://github.com/AlazabDev/az-mcp.git /mnt/mcp/az-mcp
cd /mnt/mcp/az-mcp
bash deploy/alazab/install.sh
```

السكربت يأخذ نسخة احتياطية من الإعدادات في `~/az-mcp-backups`، يولّد المفاتيح الناقصة في `.env`،
يبني المشروع، ثم يشغّله على `127.0.0.1:3210`. لا يلمس Nginx ولا أي خدمة أخرى في PM2.

ملف `.env.example` جاهز للإنتاج: لو `.env` غير موجود ينسخه السكربت بنفسه. لتعديل شيء قبل التشغيل:
`cp .env.example .env && nano .env`. اترك المفاتيح السرية معلّقة (#) ليولّدها السكربت على السيرفر.

لو البورت 3210 مشغول: `AZ_MCP_PORT=3220 bash deploy/alazab/install.sh`، وعدّل نفس الرقم في
`upstream az_mcp_hub` داخل ملف Nginx.

احفظ نسخة من `.env` في مكان آمن: ضياع `MCPHUB_CREDENTIAL_ENCRYPTION_KEY` يعني ضياع المفاتيح المشفّرة.

## 2أ. Nginx على سيرفر جديد

للسيرفر الذي لا يوجد عليه إعداد سابق لـ `mcp.alazab.com`. تأكد أولاً أن الأمر الأول لا يُظهر شيئاً،
وأن الدومين يشير إلى هذا السيرفر:

```bash
sudo nginx -T 2>/dev/null | grep mcp.alazab.com
sudo cp deploy/alazab/nginx-new-server.conf /etc/nginx/conf.d/mcp.alazab.com.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d mcp.alazab.com --redirect
```

لا تسجّل الدخول قبل نجاح certbot، لأن الاتصال قبله غير مشفّر.

## 2ب. Nginx على السيرفر القديم (بخدمات دفترة وSupabase وغيرها)

قارن أولاً مع الملف الحي قبل الاستبدال:

```bash
sudo nginx -T | less                       # ابحث عن server_name mcp.alazab.com واعرف مسار ملفه
LIVE=/etc/nginx/sites-available/mcp.alazab.com   # عدّل المسار حسب ما ظهر
sudo cp "$LIVE" ~/mcp.alazab.com.nginx.bak
diff "$LIVE" deploy/alazab/nginx-mcp.alazab.com.conf
sudo cp deploy/alazab/nginx-mcp.alazab.com.conf "$LIVE"
sudo nginx -t && sudo systemctl reload nginx
```

مسارات دفترة وSupabase وMagicPlan وUberFix وAzure وWhatsApp المباشرة باقية كما هي.

## 3. إضافة خدمة

من الواجهة: الخوادم ← إضافة، بحساب المسؤول، والنوع Streamable HTTP. مثال دفترة:
`http://127.0.0.1:8766/daftra/mcp`. ثم اجمع الخدمات في مجموعات (مثلاً finance).

## 4. ربط Claude

في إعدادات Claude أضف موصلاً مخصصاً (custom connector) بعنوان المجموعة:
`https://mcp.alazab.com/mcp/finance`، ثم وافق على شاشة الدخول.

## 5. مساحة العمل مع Claude وخزنة الأسرار

اتصال واحد يكفي للمهام والقرارات وحالة الخوادم واستخدام الأسرار:

1. من **ربط الوكلاء** فعّل **مساحة العمل المشتركة** (متوقفة افتراضياً).
2. أضف في Claude موصلاً مخصصاً بعنوان `https://mcp.alazab.com/mcp-work`، ووافق بحساب المسؤول.
3. تابع من **مركز العمل**: ما ينتظرك، وما هو عند Claude، والخوادم المتوقفة.

البيانات في `data/alazab-work.json`. Claude لا يعمل من نفسه عند إضافة مهمة؛ يقرأها عندما تفتح معه محادثة.

**الأسرار:** عندما يحتاج Claude إلى مفتاح، يطلبه باسمه وسببه ويظهر في مركز العمل. أدخل القيمة من
**خزنة الأسرار**، وراجع العناوين المسموح بها والصلاحية قبل الحفظ. Claude يستخدم السر دون أن يراه.

لاستخدام سر داخل خادم على الـ Hub: فعّل خيار الخوادم للسر، ثم اكتب `${VAULT_اسم_السر}` في env أو headers
أو OAuth client secret، وأعد تحميل الخادم بعد أي تغيير للقيمة. خادم الـ URL يحصل على السر فقط إذا كان عنوانه
ضمن العناوين المسموح بها. خادم الأوامر (stdio) يستلم القيمة نفسها، فلا تعطها إلا لحزمة تثق بها.

حدود يجب معرفتها:

- ما ترد به الخدمة يصل للوكيل. لا تسمح بعنوان يرجّع أسراراً أخرى في ردوده.
- من يملك دخول root على السيرفر يستطيع فك التشفير، لأن المفتاح في `.env`.
- استخدم توكن بأقل صلاحيات وتاريخ انتهاء من الخدمة نفسها.
- زر **اختبار** يسأل الخدمة التي أصدرت السر بطلب قراءة فقط على عنوانها الرسمي. كلمات مرور قواعد البيانات والأسرار الداخلية ليس لها اختبار آلي.
- زر **نسخ** يعمل فقط لمسؤول مسجّل دخوله من اللوحة، وكل نسخة تُسجَّل في سجل الاستخدام. مفاتيح API ووكلاء الذكاء الاصطناعي لا يستطيعون النسخ أو الاختبار.
- الملف هو `data/alazab-vault.json`، ويحتاج `MCPHUB_CREDENTIAL_ENCRYPTION_KEY` نفسه عند الاستعادة.
- مصمم لنسخة Hub واحدة، وليس لعدة نسخ تعمل معاً.

## 6. تشغيل الخوادم: ALAZAB Operations MCP

اتصال واحد لـ Claude وChatGPT لمتابعة الخوادم وتشغيل خدماتها، بصلاحية لكل خادم وسجل لكل عملية.

```
Claude / ChatGPT -> /mcp-ops (دخول المسؤول OAuth) -> الصلاحيات والموافقات والسجل -> SSH -> وكيل على كل خادم
```

**ربط خادم** من سيرفر الـ Hub، بمستخدم الـ Hub نفسه. الهدف هو دخول إداري موجود عندك (alias أو user@host) يملك sudo:

```bash
bash deploy/alazab/ops/add-server.sh oci1 USER@HOST
bash deploy/alazab/ops/add-server.sh oci1 USER@HOST --allow "nginx pm2:api docker:erp"   # ما يُسمح بتغييره
```

بعدها من صفحة **سيرفرات العزب**: اختر صلاحية كل خادم، وفعّل الـ MCP، ثم أضف العنوان
`https://mcp.alazab.com/mcp-ops` كموصل مخصص في Claude أو ChatGPT.

| الصلاحية | المعنى |
| --- | --- |
| مقفول | لا يصل الوكيل للخادم |
| قراءة فقط (الافتراضي) | الصحة والخدمات والسجلات والمنافذ |
| التغيير بموافقتي | كل تغيير ينتظر موافقتك في الصفحة لمدة ساعة |
| التغيير ينفذ مباشرة | بدون انتظار، وفي حدود قائمة `--allow` فقط |

لو الدخول للخادم متاح من جهازك فقط، نفّذ هذا السطر من جهازك (بأسماء الدخول عندك):

```bash
ssh gcp-r "bash /mnt/mcp/az-mcp/deploy/alazab/ops/add-server.sh oci1 export" | ssh -T oci-r "tr -d '\r' | bash -s" | ssh gcp-r "bash /mnt/mcp/az-mcp/deploy/alazab/ops/add-server.sh oci1 import"
```

لو الخادم هو نفسه سيرفر الـ Hub، اكتب `local` مكان الدخول: `add-server.sh gcp local`.

**أوامر الإصلاح** متوقفة افتراضياً. لتفعيلها على خادم أضف `--commands on` لأمر الربط (وعند الربط من جهازك تُضاف بعد `export`)، ولإيقافها `--commands off`.
الوكيل يقترح الأمر، وأنت تقرأ نصه في الصفحة وتوافق، ثم يُنفذ بصلاحية root. الأمر ينتظر الموافقة دائماً، حتى مع "التغيير ينفذ مباشرة".

**مهام جاهزة** (نشر، نسخ احتياطي): ضع سكربتاً على الخادم نفسه، ثم يُطلب باسمه فقط وبلا أي مدخلات:

```bash
sudo install -o root -g root -m 755 backup.sh /etc/alazab-ops/tasks/backup
```

المهمة تعمل بصلاحية root وبحد أقصى 15 دقيقة. وجودها في المجلد هو الإذن بها.

كيف يحمي نفسه:

- لا يُنفذ أمر حر إلا إذا فعّلته على الخادم ووافقت على نصه. مفتاح الـ Hub مربوط على كل خادم ببرنامج واحد: `/usr/local/sbin/alazab-ops-agent`.
- قائمة المسموح محفوظة على الخادم نفسه بملكية root، ولا يستطيع الـ Hub تغييرها. خدمات مثل ssh والشبكة والجدار الناري مرفوضة دائماً.
- قبل أي عملية يتأكد من مفتاح SSH للخادم ومن رقم الجهاز. لو تغيّر أحدهما لا ينفذ شيئاً.
- الموافقة وتغيير الصلاحيات من جلسة دخول في اللوحة فقط، وليس بمفتاح API.
- السجل في `data/alazab-ops/audit/` ملف لكل شهر، ونسخة من كل تغيير في syslog على الخادم (`journalctl -t alazab-ops`).

حدود يجب معرفتها:

- إخفاء الأسرار في السجلات يغطي الأشكال الشائعة ولا يضمن كل شيء.
- من يملك root على سيرفر الـ Hub يملك المفتاح `data/alazab-ops/id_ed25519`.
- إضافة خدمة في Docker أو PM2 لقائمة المسموح تعني إعادة تشغيل ما بداخلها كما هو.

**فصل خادم:** `bash deploy/alazab/ops/remove-server.sh oci1 USER@HOST`

## الرجوع للخلف

`pm2 stop az-mcp`، ثم أعد ملف Nginx المحفوظ في `~/mcp.alazab.com.nginx.bak` ونفّذ `sudo nginx -t && sudo systemctl reload nginx`.

## ترقية النواة لاحقاً

```bash
git remote add upstream https://github.com/samanhappy/mcphub.git   # مرة واحدة
git fetch upstream --tags && git merge <الإصدار>
bash deploy/alazab/install.sh
```

## Import many secrets from CSV

On the vault page choose **Import CSV**, download the template, fill one row per secret, then choose the filled file.

| Column | Values |
| --- | --- |
| `name` | `A-Z`, `0-9`, `_`; names starting with `EXAMPLE_` are skipped |
| `value` | The secret, at least 8 characters |
| `hosts` | Allowed hosts separated by a space; may be empty only when `use_in_servers` is `yes` |
| `description` | Free text |
| `access` | `read` (default) or `write` |
| `placement` | `bearer` (default), `basic` or `header` |
| `header_name` | Required when `placement` is `header` |
| `use_in_servers` | `yes` or `no` (default) |
| `expires` | `YYYY-MM-DD` or empty |

In Excel, format the `value` column as Text first, otherwise long numbers are changed. Delete the file after importing.
