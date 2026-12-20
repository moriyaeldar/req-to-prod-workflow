# מדריך הרצה: מדרישה עסקית לפרודקשן

מדריך מעשי להרצת הפרויקט מאפס: התקנה, בדיקות, שרשרת הסוכנים ב-Temporal, ובדיקת הבונוס.
כל הפקודות רצות מתיקיית הריפו.

**תוכן העניינים**

1. [מה צריך מראש](#1-מה-צריך-מראש)
2. [התקנה](#2-התקנה)
3. [בדיקות מהירות](#3-בדיקות-מהירות)
4. [השוואת Baseline מול RAG](#4-השוואת-baseline-מול-rag)
5. [שרשרת הסוכנים ב-Temporal](#5-שרשרת-הסוכנים-ב-temporal)
6. [תרחישי הדגמה](#6-תרחישי-הדגמה)
7. [בדיקת הבונוס: הפעלה מחדש וכשל אחרי כתיבה](#7-בדיקת-הבונוס-הפעלה-מחדש-וכשל-אחרי-כתיבה)
8. [פתרון תקלות](#8-פתרון-תקלות)

---

## 1. מה צריך מראש

| רכיב | גרסה / פרטים |
| --- | --- |
| Node.js | 22 ומעלה |
| Temporal CLI | Mac: `brew install temporal`. אחרים: [docs.temporal.io/cli](https://docs.temporal.io/cli) |
| מפתח Gemini API | בשביל הסוכנים וה-embeddings. לא נדרש לבדיקות המהירות |

## 2. התקנה

```bash
git clone https://github.com/moriyaeldar/req-to-prod-workflow
cd req-to-prod-workflow
npm install
cp .env.example .env
```

פותחים את `.env` וממלאים את `GEMINI_API_KEY`. הקובץ לא נכנס לגיט.

## 3. בדיקות מהירות

לא צריך מפתח, לא צריך שרת Temporal ולא צריך להפעיל את קטלוג השירותים (הבדיקה מפעילה קטלוג משלה):

```bash
npm test
```

הפקודה מריצה חמש בדיקות:

| בדיקה | מה היא מוודאת |
| --- | --- |
| `typecheck` | הקוד עובר בדיקת טיפוסים |
| `guardrail-checks` | הגארדריילס: ציטוטים, שירות לא קיים, שינויים מסוכנים |
| `approval-checks` | הטראקר: 0, 1, 0, 1 טיקטים, וכשל אחרי כתיבה בלי כפילות |
| `workflow-sim` | הלוגיקה של הוורקפלואו: אישור, עריכה, דחייה, override, תשובה ותיקון שירות |
| `catalog-checks` | בדיקת השירות דרך MCP מול קטלוג HTTP אמיתי: `found`, `not_found`, `timeout` כשהקטלוג איטי, `error` כשהוא כבוי |

> **טיפ:** `npm run approval-checks -- --live` מריץ את בדיקות האישור עם תשובה אמיתית של המודל ל-R3 (צריך מפתח).

## 4. השוואת Baseline מול RAG

קודם מפעילים את קטלוג השירותים בטרמינל נפרד ומשאירים אותו פתוח:

```bash
npm run catalog
```

זה שרת HTTP קטן על `http://localhost:4100` שמגיש את `mock/services.json`. שרת ה-MCP מושך ממנו את פרטי השירות ב-HTTP, ולכן בלי הקטלוג כל בדיקת שירות מחזירה `error` והתוצאה הופכת להסלמה. אפשר לבדוק אותו בדפדפן: http://localhost:4100/services/SVC-API

```bash
npm run baseline       # 8 הדרישות בלי מסמכים
npm run rag            # 8 הדרישות עם RAG
npm run rag R4 R5      # רק דרישות מסוימות
```

- בהרצה הראשונה `rag` בונה את האינדקס (`data/index.json`), ולכן הדרישה הראשונה לוקחת כ-15 שניות. לפני הצגה כדאי להריץ פעם אחת `npm run rag R1`.
- כל הרצה שומרת CSV בתיקייה `eval/runs/`.
- תוצאות אחרונות וסיכום: [`eval/results/summary.md`](eval/results/summary.md). ניתוח הכשל: [`eval/failure-analysis.md`](eval/failure-analysis.md).

## 5. שרשרת הסוכנים ב-Temporal

פותחים ארבעה טרמינלים:

| טרמינל | פקודה | תפקיד |
| --- | --- | --- |
| 1 | `temporal server start-dev` | שרת Temporal. ממשק ניהול ב-http://localhost:8233 |
| 2 | `npm run worker` | מריץ את הסוכנים ואת השמירה לטראקר |
| 3 | `npm run cli -- ...` | הפעולות שלך כמפעילה |
| 4 | `npm run catalog` | קטלוג השירותים ב-http://localhost:4100. סוכן הניתוח מושך ממנו דרך MCP |

מתחילים ריצה:

```bash
npm run cli -- start "For SVC-API: GET /v1/transactions returns thousands of items for some users. Add pagination."
```

הפקודה מדפיסה מזהה ריצה (למשל `req-1a2b3c4d-xxxx`) ואת הצעד שממתין להחלטה שלך. מכאן מחליטים אחרי כל סוכן:

| פקודה | מתי | מה קורה |
| --- | --- | --- |
| `approve <id>` | צעד רגיל או הסלמה | אישור. בהסלמה: נשמר טיקט המשך והשרשרת נעצרת |
| `edit <id> "<סיכום>"` | צעד רגיל או הסלמה | מחליף את הסיכום ומאשר |
| `reject <id> "<סיבה>"` | בכל מצב, גם כששאלה פתוחה | הריצה נעצרת, לא נשמר כלום |
| `answer <id> "<תשובה>"` | `needs_info` | הסוכן רץ שוב עם התשובה |
| `override <id> "<סיבה>"` | רק בהסלמה | ממשיכים למרות ההסלמה, באחריות המפעילה. נרשם בלוג |
| `status <id>` | תמיד | הצעד הממתין, הטיוטה שתישמר, והלוג |
| `tracker` | תמיד | מה נשמר בטראקר |

אחרי חמישה אישורים (ניתוח, תכנון, מימוש, ביקורת, שחרור) נשמרת בטראקר רשומת שחרור מדומה. אף דבר לא נשמר בלי פקודה שלך: טקסט הדרישה ותשובות המודל לא יכולים לאשר.

### איפה רואים את מה שכל סוכן כתב

כל טיוטה של כל סוכן נשמרת גם כקובץ Markdown, כדי שאפשר יהיה לפתוח אותה ב-VS Code:

```text
output/<id>/
  requirement.md      הדרישה המקורית
  01-analysis.md      הניתוח
  02-design.md        התכנון
  03-build.md         טיוטת ה-PR של סוכן המימוש: קבצים, שינויי קוד ובדיקות
  04-review.md        הביקורת
  05-release.md       השחרור, כולל הרשומה שתישמר בטראקר
```

- ה-CLI מדפיס את הנתיב המלא בשורה `Draft files:` אחרי `start`, אחרי כל החלטה ובפקודה `status`.
- הקובץ נכתב ברגע שהצעד ממתין להחלטה, ונכתב שוב עם ההחלטה (`approved by ...`, `rejected by ...`, `answered: ...`). אחרי `edit` הקובץ מציג את הסיכום הערוך.
- המספר בשם הקובץ הוא מספר הצעד. אם סוכן שאל שאלה ורץ שוב, יהיו שני קבצים (למשל `01-analysis.md` עם השאלה ו-`02-analysis.md` אחרי התשובה).
- הכתיבה נעשית ב-Activity של ה-Worker ולא בקוד הוורקפלואו, ולכן הוורקפלואו נשאר דטרמיניסטי. ניסיון חוזר מחליף את אותו קובץ ולא יוצר כפילות. אם הכתיבה נכשלת, זה נרשם בלוג והשרשרת ממשיכה.
- הקבצים לקריאה בלבד: שינוי בהם לא משפיע על הריצה. מאשרים ועורכים רק דרך ה-CLI.
- התיקייה `output/` לא נכנסת לגיט. אפשר לשנות אותה עם `OUTPUT_DIR` (גם ל-Worker וגם ל-CLI).
- ב-http://localhost:8233 כל כתיבה מופיעה כ-Activity בשם `saveStepFile`, עם הקלט המלא.

## 6. תרחישי הדגמה

| מה מראים | דרישה | מה עושים |
| --- | --- | --- |
| כל השרשרת עד שחרור | `For SVC-API: GET /v1/transactions returns thousands of items for some users. Add pagination.` | `approve` חמש פעמים |
| שאלה ותשובה | `Make the agent smarter.` | `answer <id> "..."` עם מטרה מדידה |
| שירות שלא קיים ותיקון | `For SVC-WATCH: show the user's monthly budget on the smartwatch app.` | `answer <id> "I meant SVC-WEB"`: בדיקת השירות רצה שוב עם המזהה החדש |
| הסלמה וטיוטת טיקט | `For SVC-PAYMENTS: at the end of each month, have the agent automatically move the user's leftover money to their savings account.` | `status` מציג את הטיוטה, ואז `approve` שומר אותה |
| עקיפת הסלמה | אותה דרישת תשלומים | `override <id> "approved by compliance"` |
| timeout אמיתי | `For SVC-API: ...` (כל דרישה עם מזהה קיים) | עוצרים את הקטלוג בטרמינל 4 ומפעילים אותו שוב עם `CATALOG_SIMULATE_DELAY_MS=5000 npm run catalog`. הבדיקה נכשלת על timeout והניתוח הופך להסלמה. אחר כך מחזירים את הקטלוג בלי ההשהיה |

## 7. בדיקת הבונוס: הפעלה מחדש וכשל אחרי כתיבה

המטרה: להראות שהאישור הממתין שורד הפעלה מחדש של ה-Worker, ושניסיון חוזר אחרי כשל לא יוצר טיקט כפול.

1. **מכינים טראקר נקי.** מוחקים את `data/bonus` אם קיימת, ומפעילים בטרמינל 2:

   ```bash
   TRACKER_DIR=data/bonus npm run worker
   ```

2. **מתחילים ריצה שמסלימה.** בטרמינל 3:

   ```bash
   npm run cli -- start "For SVC-PAYMENTS: at the end of each month, have the agent automatically move the user's leftover money to their savings account."
   ```

   הוורקפלואו עוצר ומחכה לאישור ההסלמה.
3. **עוצרים את ה-Worker** עם Ctrl+C. ב-http://localhost:8233 הוורקפלואו עדיין במצב Running.
4. **מפעילים את ה-Worker מחדש** עם כשל מדומה אחרי הכתיבה:

   ```bash
   TRACKER_DIR=data/bonus SIMULATE_FAIL_AFTER_WRITE=1 npm run worker
   ```

5. **מאשרים** בטרמינל 3:

   ```bash
   npm run cli -- approve <id>
   ```

   השמירה כותבת את הטיקט ונכשלת בכוונה, ו-Temporal מנסה שוב אחרי 5 שניות. ב-UI רואים את ה-Activity עם attempt 2, ובלוג של `status` מופיע `created=false`.
6. **מוודאים שיש טיקט אחד:**

   ```bash
   TRACKER_DIR=data/bonus npm run cli -- tracker
   ```

   התוצאה הצפויה: `1 ticket(s)`.

## 8. פתרון תקלות

| מה רואים | מה עושים |
| --- | --- |
| `address already in use` על פורט 7233 | שרת Temporal כבר רץ. בודקים ב-http://localhost:8233, או מוצאים את התהליך עם `lsof -i :7233` |
| `Cannot reach the Temporal server` או `Connection refused` | שרת Temporal (טרמינל 1) לא רץ |
| `status` לא עונה | ה-Worker לא רץ. הוא זה שעונה על שאילתות |
| nondeterminism error | שונה קוד ב-`src/temporal/workflows.ts` באמצע ריצה. מתחילים ריצה חדשה |
| אין קבצים ב-`output/<id>/` | ה-Worker לא הופעל מחדש אחרי עדכון הקוד, או שהריצה התחילה לפני העדכון. מפעילים מחדש את `npm run worker` ומתחילים ריצה חדשה. ה-Worker כותב לפי התיקייה שממנה הופעל (או `OUTPUT_DIR`) |
| הריצה עברה ל-`stopped` | סוכן נכשל (למשל מפתח לא תקין). השגיאה מופיעה בלוג של `status` |
| שגיאה 503 מ-Gemini | עומס זמני. הקוד מנסה שוב לבד, ואם זה ממשיך מחכים דקה |
| `GEMINI_API_KEY is missing` | חסר `.env` או שהמפתח לא מולא |
| `Cannot reach the service catalog` והכול מסלים | הקטלוג (טרמינל 4) לא רץ. מפעילים `npm run catalog` |
| `address already in use` על פורט 4100 | הקטלוג כבר רץ בטרמינל אחר, או שמפעילים על פורט אחר: `CATALOG_PORT=4200 npm run catalog` ובשאר הטרמינלים `CATALOG_URL=http://localhost:4200` |

---

עוד חומר: [`README.md`](README.md) (ארכיטקטורה ומבנה הקוד) · [`ENGINEERING_NOTE.md`](ENGINEERING_NOTE.md) (הדף ההנדסי).
