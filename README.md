# مهامي — لستة مهام على الموبايل

تطبيق لستة مهام بسيط بالعربي المصري، شغال على الموبايل (RTL، موبايل-فرست)، فيه تسجيل دخول حقيقي وحفظ مهام لكل حساب على حدة.

**Developed By Eng. Mahmoud Abdelwahab**

## لينكات شغالة

| الاستضافة | اللينك |
| --- | --- |
| GitHub Pages | https://mahmoud25e.github.io/mahami/ |
| Firebase Hosting (Google) | https://mahami-tasks-70683.web.app |

الحساب والمهام واحد على الاتنين — سجّل دخول من أي لينك وهتلاقي نفس المهام.

> ليه مش Netlify؟ مزوّدي الخدمة في مصر بيحجبوا عناوين Netlify على مستوى الشبكة، فالموقع كان بيرجع `ERR_CONNECTION_FAILED` من غير VPN. الكود بقى ملف واحد ثابت بيشتغل على أي استضافة، والبيانات على Firebase (جوجل).

## إيه اللي جواه

- **تسجيل دخول وحساب جديد**: اسم مستخدم + كلمة سر. الحساب بيتعمل في Firebase Authentication (كلمة السر متخزنة عند Firebase، مش عندنا)، والجلسة بتتجدد تلقائيًا وتفضل مفتوحة على الجهاز.
- **حفظ مهام لكل حساب**: كل مستخدم عنده لسته منفصلة في Firebase Realtime Database، وقواعد الأمان بتمنع أي حد يقرا أو يكتب بيانات حد تاني (كل مسار مربوط بـ `auth.uid`).
- **إضافة / تعديل / تشطيب / حذف** أي مهمة، مع علامة «مستعجلة» للمهام المهمة.
- **عدّاد** للفاضل والمكتمل وشريط تقدّم، وقسم للمكتمل بيتفتح ويقفل.
- **حماية**: قواعد قاعدة البيانات بترفض أي طلب من غير تسجيل دخول، وبترفض أي مهمة من غير عنوان أو أطول من ٣٠٠ حرف، والـ CSP مقفول على دومينات Firebase والخطوط بس.

## الملفات

```
index.html       التطبيق كله (HTML + CSS + JS، ملف واحد)
firebase.json    إعدادات نشر Firebase Hosting والهيدرز
.firebaserc      المشروع الافتراضي
.nojekyll        عشان GitHub Pages ما يشغّلش Jekyll
```

## تشغيل محلي

```bash
python3 -m http.server 8080
# افتح http://localhost:8080
```

مفيش build ولا اعتماديات.

## الباك اند (Firebase)

- مشروع Firebase: `mahami-tasks-70683` (خطة Spark المجانية، من غير كارت).
- Authentication: Email/Password مفعّل. اسم المستخدم بيتحوّل لإيميل داخلي `<username>@users.mahami.app` — المستخدم مش شايفه ومش محتاج إيميل حقيقي.
- Realtime Database (europe-west1): `users/<uid>/profile` و `users/<uid>/tasks/<taskId>`، و`usernames/<username>` عشان الأسماء متتكررش.

### قواعد قاعدة البيانات

```json
{"rules":{"users":{"$uid":{".read":"auth != null && auth.uid === $uid","profile":{".write":"auth != null && auth.uid === $uid && !data.exists()",".validate":"newData.hasChildren(['username','createdAt'])"},"tasks":{".write":"auth != null && auth.uid === $uid","$taskId":{".validate":"newData.hasChildren(['title','done']) && newData.child('title').isString() && newData.child('title').val().length > 0 && newData.child('title').val().length <= 300 && newData.child('done').isBoolean()"}}}},"usernames":{"$name":{".write":"auth != null && !data.exists() && newData.val() === auth.uid"}}}}
```

## النشر

- **GitHub Pages**: أي push على `main` بينشر أوتوماتيك.
- **Firebase Hosting**: `firebase deploy --only hosting` (بعد `firebase login`).

نفس `index.html` بيشتغل على أي استضافة تانية (Vercel، Cloudflare Pages، أي حاجة) من غير أي تعديل، لأن الباك اند كله على Firebase.
