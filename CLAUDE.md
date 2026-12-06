# OneSoft ERP Desktop — تعليمات العمل

## المصدر الرسمي
- المستودع: https://github.com/nousirwork-dotcom/ONESOFT-ERP-CLEAN (عام — Public).
- التطوير يبدأ دائمًا من `main` فقط. لا نعمل من فروع golden / agent / subrepl / acceptance / release القديمة.
- مستودع `ONESOFT-ERP-ARCHIVE` (خاص) يُستخدم فقط عند طلب صريح لاسترجاع تاريخ قديم.
- المجلد الأب يحتوي `OneSoft-ERP-Desktop-68422231.bundle` كنسخة احتياطية من التصدير — لا تحذفه.

## بداية كل جلسة
1. `git fetch origin --tags` وقارن `main` مع `origin/main` (`git rev-list --left-right --count main...origin/main`).
2. لو GitHub فيه شغل أحدث: اعمل `git pull --ff-only` قبل أي تعديل. لا تعمل force push أبدًا.

## بعد كل مهمة مكتملة ومختبرة
1. `git commit` بوصف واضح لما تغيّر ولماذا.
2. `git push` في نفس الجلسة (push عادي يحافظ على التاريخ).
3. لو `main` محمي: ارفع فرع الشغل وافتح Pull Request وتابع الفحوص حتى تنجح.
4. المستودع عام: قبل أي push راجع الفرق (`git diff origin/main..`) وتأكد من عدم وجود أسرار
   أو توكنات أو مفاتيح ترخيص خاصة أو بيانات عملاء حقيقية.

## الإصدارات (Windows)
- رقم الإصدار يُكتب في: `version.json` (المصدر الأساسي — المثبّت ومعالج الترقية وشاشة الترحيب تقرأ منه)،
  `client-app/package.json`، `server-app/package.json`، `installer/package.json`،
  `installer/electron-builder.yml` (`extraMetadata.version`)، `electron/package.json`، `electron/splash.html`.
- `version.json` → `schemaVersion` يجب أن يساوي `REQUIRED_SCHEMA_VERSION` في `server-app/src/schema-version.ts`،
  لأن `UpgradeManager` يتحقق منه بعد الترقية.
- مسار النشر الوحيد المعتمد: `.github/workflows/client-windows-release.yml`
  (يعمل تلقائيًا عند push لـ tag بصيغة `v*`). يبني x64 + ia32، ويختبر تثبيتًا جديدًا،
  ثم يرقّي v1.0.0 → الإصدار السابق `BASELINE_VERSION` (مع بيانات اختبار ومستخدم بكلمة مرور وفحص الدخول) → المرشح،
  ولا ينشر إلا بعد نجاح كل الاختبارات.
- بعد كل نشر ناجح: حدّث `BASELINE_VERSION` و`BASELINE_SCHEMA_VERSION` في الـworkflow إلى الإصدار الذي نُشر ورقم مخططه (من `schema-version.ts` عند الـtag).
- `update-manifest.json` يُحدَّث فقط بعد التأكد أن رابط المثبّت المنشور يعمل وأن SHA-512 فيه مطابق لـ `latest.yml` في الإصدار.
- احتفظ بنسخة من المثبّت النهائي في مجلد `releases` في مجلد الشغل (خارج المستودع).

## نسخة التطوير على الجهاز (نافذة ديسكتوب مع تحديث فوري)
- التشغيل: اختصار سطح المكتب «ون سوفت – تطوير» → `scripts/dev/start-dev-desktop.ps1`.
- يشغّل: PostgreSQL منفصل للتطوير (`C:\OneSoftDev\pgdata`، بورت 5440، قاعدة `onesoft_dev`)،
  ثم server-app على 3000 (يُبنى من المصدر عند كل تشغيل)، ثم Vite على 5000، ثم نافذة Electron
  بـ `ONESOFT_DEV_URL` فتظهر تعديلات الواجهة فورًا بدون بناء.
- تعديلات السيرفر تحتاج إعادة تشغيل السيرفر (أغلق عملية `node dist/index.mjs` ثم افتح الاختصار).
- السجلات: `C:\OneSoftDev\logs`. الإعدادات والبيانات كلها تحت `C:\OneSoftDev` — لا تستخدم ProgramData ولا قواعد العملاء.

## حماية بيانات العملاء
- لا تُستخدم قواعد بيانات العملاء ولا بيانات المؤسسة 6 في أي اختبار.
- سياسة التحديث: لا حذف ولا تعديل لبيانات العميل أو إعداداته، الـMigrations مرقمة وآمنة لإعادة التشغيل،
  ونسخة احتياطية تلقائية قبل أي ترقية.
