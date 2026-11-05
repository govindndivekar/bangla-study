# Bangla Study

Turns a Bengali passage into the six-part study format: the passage, a simple Bangla meaning, Banglish, an English translation, Anki cards and a quick test. Results and words are saved on each device and in online storage.

The Android app is at <https://govindndivekar.github.io/bangla-study/>.

## Install on Android

1. Open the address above in Chrome.
2. Open Chrome's menu and choose **Add to Home screen**, then **Install**.
3. Open Bangla Study from the home screen and sign in with OpenRouter.
4. Open **Settings** and sign in under **Online storage** with the email and password you were given.
5. To study, select text in Chrome, tap **Share** and choose **Bangla Study**, or paste text into the app.

## Install in Chrome

1. Unzip `bangla-study-extension.zip` into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select that folder.
4. Click the Bangla Study icon to open the side panel, then sign in with OpenRouter.

## Use it

- Select Bengali text on a page, right-click and choose **Study in Bangla Study**, or paste text into the panel.
- Underlined words in the passage jump to their cards.
- **I know this word** removes a word from future cards and exports.
- **Compare with another model** runs the same passage on a different free model.

## Anki

**Add to Anki** needs desktop Anki with the AnkiConnect add-on. The first time, Anki shows a popup, so choose Yes.

**Download for Anki** makes a file for Anki's File, then Import. It creates the Bangla Study deck by itself. On Android, share it to AnkiDroid or import it there.

## Online storage

Everything saves on the device first and uploads when online, so the app keeps working offline. Accounts are created in the Supabase dashboard. To change a password, use **Authentication**, then **Users**.

Run `supabase/schema.sql` once on a new Supabase project.

## If it fails

1. On the failed screen, choose **Show what happened**. It lists the model and reason for each request.
2. For the full record, open <https://openrouter.ai/logs> while signed in. Check **Finish Reason** and **Output** under Generations, and the status codes under Upstream Requests.
3. For the app's own log, right-click inside the panel, choose **Inspect**, then open **Console** and look for `[Bangla Study]`, or **Network** and look for `chat/completions`.

## Develop

```
npm install
npm test            # unit tests
npm run test:e2e    # builds both apps, then tests them in Chromium
npm run package     # builds bangla-study-extension.zip
npm run build:web   # builds the Android web app into dist-web
```

`@playwright/test` is pinned to match the Chromium installed where this was built. Change the version, or run `npx playwright install chromium`, on another machine.

Pushing to `main` deploys the web app through GitHub Actions. The design and roadmap are in `docs/ARCHITECTURE.md`.
