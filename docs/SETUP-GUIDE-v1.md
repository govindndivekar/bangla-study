# Bangla Study v1: setup and usage guide

_For version 1 of the Chrome extension (manifest version 0.1.1). The code on `main` is version 2, which adds the Android web app and online storage; some steps differ there._

## What Bangla Study does

Bangla Study is a Chrome extension that turns any Bengali passage into a study sheet: the passage, a simple Bangla meaning, Banglish (Bengali in English letters), an English translation, flashcards for new words, and a quick test. It opens in Chrome’s side panel and saves everything on your computer. This guide covers version 1 (extension version 0.1.1).

Before you start, you need:

- Google Chrome version 116 or newer (other Chromium browsers such as Edge or Brave usually work the same way).
- The file `bangla-study-extension.zip` (built with `npm run package`, or shared by whoever set you up).
- A free [OpenRouter](https://openrouter.ai) account. You can create it during sign-in.
- Optional: [Anki](https://apps.ankiweb.net) on your computer, if you want to review the flashcards there.

The app only ever uses OpenRouter’s free models, so it cannot spend money. Passages you study are sent to the free model you pick, and some model providers may keep or train on that text, so avoid pasting anything private.

## Install the extension in Chrome

The extension is not in the Chrome Web Store, so you load it from a folder on your computer. Pick that folder’s place carefully first, because moving it later loses your data (see the warning section below).

1. Make a permanent folder for it, for example `Documents/BanglaStudy`. Avoid Downloads, the Desktop or any temporary folder you might clean up.
2. Unzip `bangla-study-extension.zip` into that folder. Inside you should see `manifest.json`, `sidepanel.html`, `background.js` and the `assets` and `icons` folders.
3. In Chrome, type `chrome://extensions` in the address bar and press Enter.
4. Turn on **Developer mode** with the switch in the top-right corner.
5. Click **Load unpacked** and choose the folder that contains `manifest.json`. Bangla Study appears in the list.
6. Click the puzzle-piece icon in Chrome’s toolbar and pin Bangla Study, so its icon is always visible.
7. Click the Bangla Study icon. The side panel opens on the right with the greeting আজ কী পড়বেন?

If Chrome says the manifest is missing, you picked the folder one level too high. Choose the inner folder that holds `manifest.json`.

## Sign in with OpenRouter

You sign in once with a free OpenRouter account. You never copy or paste an API key yourself: OpenRouter creates a key labelled “Bangla Study” and hands it straight to the extension.

1. Open the side panel and click **Sign in with OpenRouter**.
2. A small OpenRouter window opens. Log in, or create a free account (Google sign-in works).
3. OpenRouter asks you to authorize Bangla Study. Approve it.
4. The window closes and the panel shows “Signed in to OpenRouter.” A text box for passages appears.

If the window closes without signing you in, use the backup route:

1. Click **Sign in with a code instead**, then **Get a sign-in code**. OpenRouter opens in a new tab.
2. Approve Bangla Study there. OpenRouter shows a code.
3. Copy the code, paste it into the panel’s box, and click **Finish signing in**.

### Free request limits

Free models are limited to 20 requests a minute and 50 requests a day for accounts that have never bought credits. Buying at least 10 US dollars of credits once raises that to 1,000 free requests a day, and the app still never spends them ([OpenRouter limits](https://openrouter.ai/docs/api/reference/limits.md)). Each passage uses one to three requests. **Settings** shows how many requests this computer has used today, and the count resets at midnight UTC.

To sign out, open **Settings** and click **Sign out**. Your passages and words stay on the computer. You can revoke the key any time on OpenRouter’s Keys page.

## Study a passage every day

There are two ways to send a passage to the app. A passage must be mostly Bengali and at most 4,000 characters.

- **From any web page:** select Bengali text, right-click it, and choose **Study in Bangla Study**. The side panel opens and starts on its own.
- **By pasting:** open the panel, paste text into **Paste a Bengali passage**, and click **Study this passage**.

Free models can take up to two minutes. The panel shows which model is reading, and you can click **Cancel**. If one model fails, the app tries the next one, up to three attempts.

### What you get back

| Section | What it shows |
| --- | --- |
| Read in Bangla | The passage, with new words underlined. Click an underlined word to jump to its card. |
| সহজ বাংলায় অর্থ | The meaning retold in simple Bangla. |
| Banglish | The passage written in English letters, for pronunciation. |
| English meaning | A plain English translation. |
| Anki cards | One card per new word: the word, its Banglish, meaning, and an example sentence in Bangla, Banglish and English. |
| Knowledge test | Short questions in Bangla. Click **Show answer** to check yourself. |

At the bottom, **Compare with another model** reruns the same passage on a different free model, which helps when a translation looks off.

### Mark words you already know

Click **I know this word** under any card. That word is hidden from future cards and is never exported to Anki again. To undo, use **Show words you know** on the result, or the **Known** list on the Words tab, and click **Keep learning**.

### The four tabs

- **Study:** the passage box and the current result. **New passage** clears it.
- **History:** every passage you have studied. Opening one costs no request. **Delete** removes it.
- **Words:** every word you have met, grouped by root form, split into Learning and Known. “Seen in N passages” shows words that keep coming up.
- **Settings:** OpenRouter sign-in, today’s request count, the model order, and backups.

Studying the exact same passage again opens the saved result instead of using a request.

### Choose which models go first

**Settings** lists the free models the app can use, best first. The app tries them from the top. Use **Up** and **Down** to move a model you like to the top, or one that keeps failing to the bottom. The list refreshes each time the panel opens, because OpenRouter adds and retires free models often.

## Send cards to Anki

Each card is exported only once, so you never get duplicates. Words marked as known are skipped. You can export from a single result (the buttons under **Anki cards**) or every new word at once from the **Words** tab. Both offer the two methods below.

### Option 1: Add to Anki directly (needs Anki open)

This puts cards straight into desktop Anki with a nicer card layout.

1. Install [Anki](https://apps.ankiweb.net) on the computer.
2. In Anki, choose **Tools**, then **Add-ons**, then **Get Add-ons**, and enter the code `2055492159` ([AnkiConnect](https://ankiweb.net/shared/info/2055492159)). Restart Anki.
3. Keep Anki open, then click **Add N to Anki** in the panel.
4. The first time, Anki shows a popup asking whether to allow the connection. Choose **Yes**.
5. The panel reports how many cards were added. They land in a deck called **Bangla Study**, using a note type also called Bangla Study.

### Option 2: Download a file for Anki

This works without AnkiConnect, and on a computer where Anki isn’t running.

1. Click **Download for Anki**. Chrome saves `bangla-study-cards.tsv`.
2. In Anki, choose **File**, then **Import**, and pick that file.
3. Click **Import**. The settings are already inside the file, and Anki creates the **Bangla Study** deck by itself.

To study on a phone, sync desktop Anki to a free AnkiWeb account and use AnkiDroid or AnkiMobile, which pick up the same deck.

## Back up and restore your data

Your passages and words live only inside this Chrome profile on this computer. Nothing is stored online, so a backup file is the only copy outside Chrome. Make one every week or two, and always before changing anything about the extension.

To back up:

1. Open **Settings** and click **Download backup**.
2. Chrome saves `bangla-study-backup-YYYY-MM-DD.json`. Keep it somewhere safe, such as Google Drive or email it to yourself.

To restore:

1. Open **Settings** and click **Restore backup**.
2. Pick the backup `.json` file. The panel says “Backup restored.”

Restoring adds to what is already there and never deletes anything. If a word is marked known in either copy, it stays known. The backup holds passages and words only, never your OpenRouter sign-in, so after restoring on a new setup you sign in again.

## Warning: moving the extension folder erases your data

Do not move, rename or delete the extension folder without a backup first. Chrome gives an unpacked extension an ID based on its folder’s location. A new location means a new ID, and Chrome treats it as a brand-new extension with empty History, empty Words, and no sign-in. Removing the extension from `chrome://extensions` deletes its data the same way.

To move the folder, update to a newer build, or switch computers safely:

1. In the current extension, open **Settings** and click **Download backup**.
2. Move or replace the folder, or set it up on the new computer.
3. In `chrome://extensions`, remove the old Bangla Study entry, click **Load unpacked**, and choose the folder in its new place.
4. Sign in with OpenRouter again.
5. Open **Settings**, click **Restore backup**, and pick the file from step 1.

If you replace the files inside the same folder (same path), Chrome keeps the same ID and your data. Click the reload arrow on the Bangla Study card in `chrome://extensions` afterwards. A backup first is still a good habit.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| “Tried N models, and none returned a usable result” | Free models are busy. Wait a few minutes and click **Try again**, or move a different model to the top in **Settings**. |
| “You’ve used today’s free requests” | The daily free limit is used up. It resets at midnight UTC. Saved passages still open from History. |
| “OpenRouter rejected the saved sign-in” | The key was revoked or expired. Sign in again from the same screen. |
| “Your OpenRouter balance is below zero” | A negative balance blocks free models too. Top the account back above zero on OpenRouter. |
| “Can’t reach OpenRouter” | Check the internet connection. |
| “This text isn’t mostly Bengali” | Select only the Bengali part of the page. |
| “This passage is over 4,000 characters” | Select a shorter part and study it in pieces. |
| “Anki is not reachable” | Open desktop Anki and check that AnkiConnect is installed, or use **Download for Anki**. |
| “Anki did not allow the connection” | Click **Add to Anki** again and choose **Yes** in Anki’s popup. |
| No “Study in Bangla Study” on right-click | Make sure text is selected first. If it is still missing, reload the extension in `chrome://extensions`. |
| History and Words are suddenly empty | The folder was probably moved or the extension re-added. Restore your latest backup from **Settings**. |

When something fails, click **Show what happened** on the error screen and then **Copy details**. Send that text to whoever set the app up for you, along with what you were doing.
