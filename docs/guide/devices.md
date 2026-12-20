# Your phone and other devices

PiSpark runs on one computer, and you can open it from your phone, your laptop or any browser you pair with it. Your sessions, agents and apps stay on that computer. Other devices just open them.

## Pick how your devices reach it

PiSpark listens only on the computer it runs on until you choose a way in:

- **Tailscale.** A private network between your own devices. Nothing is open to the internet, and it's the easiest choice. Install [Tailscale](https://tailscale.com/download) on the computer and on your phone, and sign both in to the same account.
- **Your own address.** A domain of yours, such as `https://pi.example.com`, behind nginx or Caddy on the same computer. The whole internet can reach the address, but only paired devices get in.

On a computer with a screen, set it up in **Settings › Remote access**: switch on **Remote access through Tailscale**, or add your address under **Your own address**. PiSpark tells you what's missing at each step.

On a server, the installer asks:

```text
How will you open PiSpark from your phone or laptop?
  1  Tailscale: a private network between your devices
  2  My own domain, behind nginx or Caddy on this computer
  3  Only from this computer for now, through SSH
```

Pick 3 to decide later. `pispark remote` asks the same question any time.

## Pair a device

Once a way in is set up, **Settings › Remote access** shows **Pair a device**; until then, it says what to set up first. Press it to get a QR code and a 6-digit code.

- **Scan the QR code** with the phone's camera, or with the PiSpark Android app.
- Or **open the address** on the device and type the code.

Name the device and press **Pair**. A code works once and lasts 5 minutes. On a server, the installer shows the code itself, and `pispark pair` shows a new one.

A paired device can do everything the computer can, including pairing the next device. To lock one out, such as a lost phone, press **Remove** beside it in **Settings › Remote access** and confirm. It works at once.

## The Android app

The [PiSpark app for Android](https://github.com/prakashrx/pispark-mobile/releases/latest) puts all your PiSpark computers in one place:

- **Now** shows what needs you on every server.
- **Apps** shows all your apps. Long-press one and choose **Add to home screen** to open it like any other app.
- **Notifications** reach you straight from your own servers, without Google in between. You can answer a question right in the notification.
- A **widget**, sharing a link or text from any app into a new session, and a fingerprint lock.

To install it, open the latest release on your phone and tap the `.apk` file. Android asks you to allow the install. Then tap **Scan pairing code**. The app updates itself: it tells you when a new version is ready.

The app needs an `https://` address, so use Tailscale or your own address rather than SSH.

## Any other browser

Open the address, pair, and use PiSpark as it is. On a phone, choose **Add to Home screen** in the browser's menu to open it like an app. On an iPhone, notifications only work from that Home Screen copy.

## Notifications

Turn them on for each device in **Settings › Notifications**. Choose what you want to hear about:

- A session needs you
- A run fails
- A long run finishes, when you weren't watching
- A schedule or routine fails
- An app has news

A notification comes only when PiSpark isn't open in front of you. Otherwise a small note shows inside PiSpark. In the Android app, notifications are set in the app's own settings.

## When an agent builds something to try

When an agent runs something for you to look at, such as a website on port 5173, it can open that port to your own devices, so it opens in your phone's browser too. It asks you first every time. Open ports are listed in **Settings › Remote access**, each with **Close**, and close by themselves after two hours unused. This needs Tailscale.
