# هاوس كيبنك

تطبيق متابعة نضافة مكاتب الميناء: لوحة مكاتب بحالة لكل مكتب، توزيع على عمال النضافة، تشيك ليست لكل دورة، بلاغات بالأعطال والمستلزمات، وتقرير للمدير.

- الموقع: https://abrahammohamed143-bit.github.io/house-keeping/
- التطبيق: APK من صفحة الإصدارات في الريبو نفسه.
- شغال بلا إنترنت: كل البيانات محفوظة على الموبايل (localStorage)، والملفات بتتخزن في الكاش.
- رقم المدير الافتراضي: 4060 (يتغير من الإعدادات).

## الملفات
- `index.html` / `styles.css` / `app.js`: التطبيق نفسه (RTL عربي، بلا مكتبات خارجية).
- `sw.js`: كاش الملفات للعمل بلا إنترنت + إشعار النسخة الجديدة.
- `android/`: غلاف WebView للأندرويد (بيحمّل `android/app/src/main/assets/index.html`).
- `.github/workflows/deploy.yml`: نشر الموقع على GitHub Pages.
- `.github/workflows/build-android-apk.yml`: بناء الـ APK ونشره في Release باسم `apk-build-<رقم البناء>`.

## نسخة جديدة
1. غيّر `APP_VERSION` في `app.js`، و`CACHE_NAME` في `sw.js`، و`?v=` في `index.html` و`manifest.webmanifest`.
2. اعمل push على `main`، والـ workflows هتنشر الموقع وتبني الـ APK.
