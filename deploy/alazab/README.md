# تشغيل Alazab MCP Hub على mcp.alazab.com

النواة: MCPHub v1.4.2 (رخصة Apache 2.0) + صفحات العزب. التشغيل Node.js + PM2 بدون Docker.

## 1. التركيب

من داخل مجلد المشروع على السيرفر، بنفس المستخدم الذي يدير PM2:

```bash
# على سيرفر جديد فقط:
# sudo mkdir -p /mnt/mcp && sudo chown "$USER" /mnt/mcp
# git clone https://github.com/AlazabDev/az-mcphub.git /mnt/mcp/az-mcp
cd /mnt/mcp/az-mcp
bash deploy/alazab/install.sh
```

السكربت يأخذ نسخة احتياطية من الإعدادات في `~/az-mcp-backups`، يولّد المفاتيح الناقصة في `.env`،
يبني المشروع، ثم يشغّله على `127.0.0.1:3210`. لا يلمس Nginx ولا أي خدمة أخرى في PM2.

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

## الرجوع للخلف

`pm2 stop az-mcp`، ثم أعد ملف Nginx المحفوظ في `~/mcp.alazab.com.nginx.bak` ونفّذ `sudo nginx -t && sudo systemctl reload nginx`.

## ترقية النواة لاحقاً

```bash
git remote add upstream https://github.com/samanhappy/mcphub.git   # مرة واحدة
git fetch upstream --tags && git merge <الإصدار>
bash deploy/alazab/install.sh
```
