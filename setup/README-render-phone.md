# Set up SocialBot on a free server from your phone (Render, no card)

This is the **no-card** way to run SocialBot. You need an iPhone or Android phone with Safari or Chrome, a GitHub account, and about 15–20 minutes. No laptop and no credit card.

At the end, the **SocialBot app** on your phone talks to your own server at `https://socialbot-xxxx.onrender.com`. The server links your WhatsApp, Messenger, Instagram, Telegram and other chats through Beeper. It can draft or send replies, run away mode, keyword replies and a daily digest, and it keeps a cloud memory that survives restarts.

**What is free here**

| Thing | Cost | Card? |
| --- | --- | --- |
| Render free web service (runs the bot 24/7) | $0 | no card needed (adding a payment method is optional) |
| GitHub private repo (encrypted memory + logins backup) | $0 | no |
| Groq AI key (free tier) | $0 | no |
| cron-job.org or UptimeRobot (keeps the server awake) | $0 | no |
| ntfy app (optional push notifications) | $0 | no |

**Why not a Hugging Face Space?** Since 2026, creating a Docker Space (which this bot needs, because it runs Beeper Server plus the bot) requires a paid Hugging Face PRO plan. Free accounts can only make static Spaces, so it doesn't fit. Render's free web service can run a Docker container with no card, so it is the free choice. Google Cloud (needs a card) is still available as an alternative: see [README-gcp-phone.md](README-gcp-phone.md).

## 1. Make a private backup repo on GitHub

Render's free servers wipe their disk whenever they restart, redeploy or go to sleep. SocialBot therefore saves everything (your Beeper logins, linked accounts, settings and memory) as **one encrypted file** in a private GitHub repo of yours, and restores it when it starts again.

1. Open **github.com** in your browser and sign in.
2. Tap **+** → **New repository**. Name it `socialbot-memory`, choose **Private**, and tick **Add a README file** (so the repo isn't empty). Tap **Create repository**.
3. Make a token: open **github.com/settings/personal-access-tokens/new**.
   - **Token name:** `socialbot-backup`
   - **Expiration:** 1 year (or custom; you will need to paste a new one when it expires)
   - **Repository access:** **Only select repositories** → `socialbot-memory`
   - **Permissions → Repository permissions → Contents:** **Read and write**
   - Tap **Generate token** and **copy** it (it starts with `github_pat_`). You won't see it again.

## 2. Get a free AI key

1. Open **console.groq.com/keys** and sign in (Google is fine).
2. Tap **Create API Key**, name it `socialbot`, and copy it (starts with `gsk_`).

## 3. Create the server on Render

1. Sign up at **render.com** with **Sign up with GitHub** and allow access to the `beeper-autoreply` repo. Don't add a card if Render offers it; you can skip that.
2. Open the one-tap deploy link:

   **https://render.com/deploy?repo=https://github.com/Bobbykelvin11/beeper-autoreply**

3. Render reads `render.yaml` and shows a form. Fill in:
   - **CONTROL_SECRET**: your own access key. Use 12 or more letters, numbers, `-` or `_`, with no spaces. Remember it: it is the key you type into the app, and it also encrypts your backup. Write it down somewhere safe.
   - **BACKUP_GITHUB_REPO**: `your-github-name/socialbot-memory`
   - **BACKUP_GITHUB_TOKEN**: the `github_pat_…` token from step 1
   - **AI_API_KEY**: the `gsk_…` key from step 2
   - Leave **AI_BASE_URL** and **AI_MODEL** as they are.
4. Tap **Deploy** (or **Apply**). The first build takes about 5–10 minutes. Wait until the service shows **Live**.
5. At the top of the service page, copy its address, for example `https://socialbot-ab12.onrender.com`.
6. Check it: open `https://socialbot-ab12.onrender.com/api/ping` in your browser. You should see a short line of text with `"ok":true`. If the deploy fails, open **Logs** on the service page. The usual cause is a CONTROL_SECRET shorter than 12 characters.

## 4. Keep the server awake

A free Render service goes to sleep after **15 minutes** with no visitors. While it sleeps the bot doesn't answer, and the first visit takes about a minute to wake it. A free uptime pinger keeps it awake:

1. Open **cron-job.org**, create a free account and sign in.
2. Tap **Create cronjob**.
   - **Title:** `socialbot keep awake`
   - **URL:** `https://socialbot-ab12.onrender.com/api/ping` (your address)
   - **Schedule:** every 10 minutes (choose "Every 10 minutes" or set minutes to `*/10`)
3. Save, and tap **Run now** once to check it gets a success response.

UptimeRobot (free monitor, 5-minute interval) works the same way.

**Limits:** Render gives 750 free instance hours a month, which is exactly one service running all month. Keep only this one free service. Render can restart free services at any time. After a restart, the server restores the last saved state, so changes from the last 10 minutes (the save interval) can be lost. The free server has 512 MB of memory, which is enough for a personal bot with a few linked accounts but tight.

## 5. Install the SocialBot app

- **iPhone:** get `SocialBot.ipa` and install it with Sideloadly, AltStore or SideStore, as you do with your other apps. If it was signed with your own developer certificate, install it the usual way.
- **Android:** get `SocialBot.apk`, open it, and allow installing from this source.

On the first screen, **Connect**:

1. **Server address:** paste `https://socialbot-ab12.onrender.com` (your address).
2. **Access key:** paste your CONTROL_SECRET.
3. Tap **Connect**. If it says it can't reach the server, it may be waking up; wait a minute and try again.

## 6. Sign in to Beeper and link your chat apps

1. Open the **Accounts** tab.
2. **Beeper account:** enter your Beeper email (create a free Beeper account in the Beeper app first if you don't have one). Type the code Beeper emails you.
3. Beeper asks you to verify the server. Tap **Start verification**, then open the Beeper app on your phone and accept the request, comparing the emoji. You can use your recovery code instead.
4. Under **Link a network**, tap the app you want:
   - **WhatsApp:** choose QR or pairing code.
     - QR: WhatsApp needs to scan it with **another device**. Show the QR on a second screen, or use **Share QR**. On the phone with WhatsApp, tap **Settings → Linked devices → Link a device** and scan it.
     - Pairing code: choose the phone-number option if it is offered, then on WhatsApp tap **Linked devices → Link a device → Link with phone number instead** and type the code.
   - **Facebook Messenger:** choose a sign-in method. If the web page sign-in doesn't finish (it can need third-party cookies), try the **username/password** method ("Messenger Lite") if it's listed. Turn on two-factor login with an **authenticator app** first, so the code is easy to find. Meta may ask you to confirm it's you.
   - **Instagram:** sign in on the page that opens. Meta may ask you to confirm it was you.
   - **Telegram:** enter your phone number, then the code Telegram sends, plus your two-step password if you have one.
5. If an account later shows **reconnect required**, tap **Re-link**.

Chats you connected inside the Beeper app on your phone are separate. Link each network again here, on the server.

## 7. Turn the bot on

1. **Chats:** each chat has **Off / Ask first / Auto**. Ask first means the bot writes a draft and you approve it in **Inbox**. New chats are off unless you switch on "answer every direct chat" in **More → AI & personality**.
2. **Home:** switch the bot **On**.
3. **More:** set up away/busy mode, keyword replies, what gets sent to you (money, emergencies…), the daily digest, and memory.

## Limits and account-ban risk

- **WhatsApp** says using unofficial apps or bots breaks its Terms of Service, and it can ban accounts temporarily or permanently. Linking through Beeper is a linked-device connection that WhatsApp doesn't officially support for automation.
- **Facebook Messenger and Instagram** (Meta) also don't allow unofficial clients or automation. They may show security checkpoints, lock the account for a while, or disable it.
- Beeper itself warns that heavy sending can get accounts suspended by the networks.
- To lower the risk: use **Ask first** by default, keep **Auto** for a few people you know, leave the delays and hourly limits on, don't send the same text to many people, and don't use auto-reply for business blasts. Use accounts you can afford to lose.
- Beeper's free plan allows **one account per network**.

## Cloud memory and backup

- The bot remembers facts about you, facts about each person, promises and conversation summaries. See and edit them in **More → What the bot remembers**.
- On Render, **everything** is saved to your private GitHub repo every 10 minutes as `socialbot-state.tgz.enc`, encrypted with your access key. **Don't change CONTROL_SECRET after setup** unless you also accept starting from an empty state, because the old backup can't be decrypted with a new key.
- **More → Cloud backup** shows the memory backup status and lets you back up or restore by hand.
- The repo must stay **Private**. The server refuses to upload to a public repo. A GitHub file can be up to 100 MB; the server stops at 70 MB.
- If the token expires, make a new one and update **BACKUP_GITHUB_TOKEN** in Render → Environment.

## Problems

- **"Wrong access key":** re-type CONTROL_SECRET exactly. Check it in Render → Environment.
- **Can't connect:** open `<address>/api/ping` in the browser. If it takes about a minute, the server was asleep. Check that the keep-awake cron job is running.
- **Service crashed or restarted:** look at Render **Logs**. If the log says the backup repo is public or the token can't see it, fix the repo or token.
- **Linked accounts gone after a restart:** BACKUP_GITHUB_REPO or BACKUP_GITHUB_TOKEN was missing or wrong when it happened. Check the logs for `statesync`.
