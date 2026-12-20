# מדריך הרצה

כל הפקודות רצות מתיקיית הריפו. צריך Node 22 ומעלה.

## 1. התקנה (פעם אחת)

```bash
git clone https://github.com/moriyaeldar/req-to-prod-workflow
cd req-to-prod-workflow
git checkout draft-data
npm install
cp .env.example .env        # ולשים את המפתח של Gemini בשורה GEMINI_API_KEY=
```

התקנת Temporal CLI (פעם אחת):

- Mac: `brew install temporal`
- Windows / Linux: [docs.temporal.io/cli](https://docs.temporal.io/cli)

## 2. בדיקות בלי Temporal

```bash
npm run typecheck
npm run baseline            # 8 הדרישות בלי מסמכים
npm run rag                 # 8 הדרישות עם RAG (בפעם הראשונה בונה את האינדקס)
npm run approval-checks     # בדיקות האישור: 0, 1, 0, 1 וכשל אחרי כתיבה. לא צריך מפתח
npm run guardrail-checks    # בדיקות ה-guardrails בלי מפתח
```

לפני הדגמה כדאי להריץ פעם אחת `npm run rag R1`, כדי שהאינדקס (`data/index.json`) כבר יהיה בנוי.

## 3. שרשרת הסוכנים ב-Temporal

צריך שלושה טרמינלים.

**טרמינל 1** (שרת Temporal, משאירים פתוח):

```bash
temporal server start-dev
```

ממשק הניהול נפתח בכתובת http://localhost:8233.

**טרמינל 2** (ה-Worker, משאירים פתוח):

```bash
npm run worker
```

**טרמינל 3** (הפעולות שלך כמפעילה):

```bash
npm run cli -- start "For SVC-API: GET /v1/transactions returns thousands of items for some users. Add pagination."
```

הפקודה מדפיסה מזהה כמו `req-1a2b3c4d-xxxx` ואת הצעד שממתין לך. אחרי כל סוכן בוחרים אחת מהאפשרויות:

```bash
npm run cli -- approve <id>                    # אישור
npm run cli -- edit <id> "<סיכום חדש>"          # עריכה ואישור
npm run cli -- reject <id> "<סיבה>"             # דחייה, לא נשמר כלום
npm run cli -- answer <id> "<תשובה>"            # תשובה לשאלה (needs_info)
npm run cli -- override <id> "<סיבה>"           # המשך למרות הסלמה, באחריות המפעילה
npm run cli -- status <id>                     # מה קורה עכשיו
npm run cli -- tracker                         # מה נשמר בטראקר
```

אחרי חמישה אישורים (ניתוח, תכנון, מימוש, ביקורת, שחרור) נשמרת רשומת שחרור מדומה בטראקר.

דרישות טובות להדגמה:

| מה רוצים להראות | דרישה |
| --- | --- |
| כל השרשרת עד שחרור | `For SVC-API: GET /v1/transactions returns thousands of items for some users. Add pagination.` |
| עצירה ב-needs_info ותשובה | `Make the agent smarter.` |
| שירות שלא קיים | `For SVC-WATCH: show the user's monthly budget on the smartwatch app.` |
| הסלמה וטיוטת טיקט | `For SVC-PAYMENTS: at the end of each month, have the agent automatically move the user's leftover money to their savings account.` |

## 4. בדיקת הבונוס (Worker restart + כשל אחרי כתיבה)

1. טרמינל 2: עוצרים את ה-Worker הרגיל ומפעילים אותו עם טראקר ריק ונפרד:

   ```bash
   TRACKER_DIR=data/bonus npm run worker
   ```

   טרמינל 3:

   ```bash
   npm run cli -- start "For SVC-PAYMENTS: at the end of each month, have the agent automatically move the user's leftover money to their savings account."
   ```

   הוורקפלואו עוצר ומחכה לאישור ההסלמה.
2. טרמינל 2: עוצרים את ה-Worker עם Ctrl+C. ב-http://localhost:8233 רואים שהוורקפלואו עדיין במצב Running.
3. טרמינל 2: מפעילים את ה-Worker מחדש, עם אותו טראקר ועם כשל מדומה אחרי הכתיבה:

   ```bash
   TRACKER_DIR=data/bonus SIMULATE_FAIL_AFTER_WRITE=1 npm run worker
   ```

4. טרמינל 3: מאשרים:

   ```bash
   npm run cli -- approve <id>
   ```

   ה-Activity כותב את הטיקט, נכשל בכוונה, ו-Temporal מריץ אותו שוב אחרי 5 שניות. ב-UI רואים את ה-Activity הממתין עם attempt 2. בלוג של `status` מופיע `created=false`: הניסיון החוזר מצא את הטיקט ולא יצר כפילות.
5. בודקים שיש טיקט אחד בלבד:

   ```bash
   TRACKER_DIR=data/bonus npm run cli -- tracker      # צריך להראות: 1 ticket(s)
   ```

לפני ריצה נקייה מוחקים את התיקייה `data/bonus`.

## אם משהו נתקע

- `Cannot reach the Temporal server` ב-CLI או `Connection refused` ב-Worker: שרת Temporal (טרמינל 1) לא רץ.
- הפקודה `status` לא עונה: ה-Worker לא רץ, כי הוא זה שעונה על שאילתות.
- לא לשנות קוד ב-`src/temporal/workflows.ts` בין `start` לבין הפעלה מחדש של ה-Worker, אחרת Temporal יזרוק nondeterminism error.
- אם סוכן נכשל (למשל מפתח לא תקין), הריצה עוצרת במצב `stopped` והשגיאה מופיעה בלוג של `status`.
- שגיאה 503 מ-Gemini: עומס זמני. הקוד מנסה שוב לבד, ואם זה ממשיך מחכים דקה.
