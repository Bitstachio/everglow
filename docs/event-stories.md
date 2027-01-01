# Event stories (future idea)

**Not built, and not planned for the first release.** This page keeps the designs and the research, so whoever builds it can start from here. Checked on 2026-12-23.

A guest taps **Story** on an event and gets a finished picture made from its photos, ready to share on Instagram. They can change the photos, the design and the words first.

**Recommendation:** build it after launch. It adds a native package, an app to register with Meta, and a new way for private photos to leave the app. Move it earlier if hosts ask for it, or already post screenshots of their event.

## Designs

### Round 2: photos on white cards (current)

<img src="https://github.com/Bitstachio/everglow/blob/70ae3b3a15cee9bd92f757d862e61f6218dd5a1e/pr-832/round-2/overview.png?raw=true" width="900" alt="Six story designs with photos on white cards">

The suggested three, larger, and the screens:

<img src="https://github.com/Bitstachio/everglow/blob/70ae3b3a15cee9bd92f757d862e61f6218dd5a1e/pr-832/round-2/picks.png?raw=true" width="800" alt="Same view, Paper band and Torn in two">

<img src="https://github.com/Bitstachio/everglow/blob/70ae3b3a15cee9bd92f757d862e61f6218dd5a1e/pr-832/round-2/flow.png?raw=true" width="800" alt="The story screen, swiping, writing the words and swapping a photo">

More: [long names and no text](https://github.com/Bitstachio/everglow/blob/70ae3b3a15cee9bd92f757d862e61f6218dd5a1e/pr-832/round-2/text-cases.png), [all files with the HTML](https://github.com/Bitstachio/everglow/tree/70ae3b3a15cee9bd92f757d862e61f6218dd5a1e/pr-832/round-2).

| | Design | Photos | Good for |
| --- | --- | --- | --- |
| **1** | **Same view.** One print, with a soft, blurred version of the scene behind it | 1 | Anything |
| **2** | **Paper band.** Black and white photos wrapped in see-through paper with the names on it | 2 | Weddings |
| 3 | **Folded card.** A zigzag card with the name on one fold | 3 | Trips |
| **4** | **Torn in two.** A photo booth strip torn in half, one half for each person | 4 | Birthdays and parties |
| 5 | **Postcard.** Your own words on the back, the second photo is the stamp | 2 | Trips |
| 6 | **One turned over.** Six prints, and one lying face down with the name on it | 6 | Big events |

**Suggested first set: 1, 2 and 4.** They cover one, two and four photos, and work with only the event name and date. Not decided yet.

Weak points: the band in 2 can cover a face. 4 could use a softer background. 5 looks empty without a message. 6 is close to an ordinary collage.

### Round 1: film strips (dropped)

<img src="https://github.com/Bitstachio/everglow/blob/70ae3b3a15cee9bd92f757d862e61f6218dd5a1e/pr-832/round-1/overview.png?raw=true" width="800" alt="Contact sheet, print envelope and test strip">

<img src="https://github.com/Bitstachio/everglow/blob/70ae3b3a15cee9bd92f757d862e61f6218dd5a1e/pr-832/round-1/flow.png?raw=true" width="700" alt="The first flow, with loading, no Instagram, no connection and a failed export">

Its loading and error screens still apply. [All files with the HTML](https://github.com/Bitstachio/everglow/tree/70ae3b3a15cee9bd92f757d862e61f6218dd5a1e/pr-832/round-1).

Dropped because the story shouldn't have a film strip, and because "23 of us, 142 photos" says little to anyone else. Counts can come back as a suggestion in the text, never by default.

## How it works

1. **Story** sits next to Filter. It shows in an open event once you have added 3 photos.
2. The story is already made. Swipe for another design, tap a photo to swap it, or Shuffle for other photos.
3. Tap the words to write up to three lines, or turn them off. The event name and date are filled in.
4. **Share to Instagram** opens it there, and you post it yourself. Without Instagram, the button says Share and opens the phone's share sheet. **Save** keeps it on the phone.

Offline or after an error, your choices stay and you can try again. Every design can be in colour or black and white. "everglow" is small, in the bottom right white edge.

## Choosing photos

On the phone, without a server: split your own photos by upload order into as many groups as the design needs, and take one from each. Shuffle takes others. Near duplicates become less likely, not impossible. No face recognition.

We only know when a photo was uploaded, not when it was taken. So a line such as "first photo at 6:12 PM" would be wrong.

## Privacy

- **Your own photos only.** The app shouldn't invite people to post what other guests took. Share and Save on a single photo stay as they are.
- **Everyone's photos could come later**, off until the organizer turns it on for the event. That needs an API field, a setting and a notice. Photos of people who left stay out, and so do reported ones.
- **Never on the picture:** guest names, the description, a place, and the invite link or code. The event name can contain names, so people can change it.
- **Just before the export**, each photo is checked again. One that is gone or hidden drops out.
- One line says "Ask the people in it before you post."
- No button when the event hasn't opened, is on hold, suspended or closed.

## Building it

- **Reuse:** the event page, bottom sheets, buttons, photo loading and `react-native-share`, whose code supports Instagram Stories.
- **Add:** `react-native-view-shot`, which [Expo lists for SDK 57](https://docs.expo.dev/versions/v57.0.0/sdk/captureRef/), to turn the view into a 1080x1920 picture. This needs a new native build. [Skia](https://docs.expo.dev/versions/v57.0.0/sdk/skia/) is the fallback: heavier, but exact.
- **Font:** 2 needs a serif. Bodoni Moda is [listed under the Open Font License](https://fontsource.org/fonts/bodoni-moda/about). Check its licence file before adding it. The drawings use a similar font as a stand-in.
- **Photo sizes:** show the 512 px copies, export from the 2048 px ones.
- **No API change** for the first version.

About 7 small pull requests:

1. The package, the settings, and a proof that the export looks right on iPhone and Android
2. Choosing the photos
3. The first design and the export
4. The story screen: swap, share, save and errors
5. The other two designs, and swiping between them
6. Writing your own words
7. The button, the docs and the test cases

### Instagram

- A Meta app ID is required ([Meta's guide](https://developers.facebook.com/docs/instagram-platform/sharing-to-stories), [announcement](https://developers.facebook.com/blog/post/2022/10/10/introducing-important-update-to-Instagram-sharing-to-stories/)).
- The background picture is a JPG or PNG, 9:16, at least 720x1280.
- For ads, Meta asks to keep 14% free at the top and 35% at the bottom ([ads guide](https://www.facebook.com/business/ads-guide/update/image/instagram-story)). We found no rule for ordinary stories, so the designs keep the words inside that area.
- The app has to check itself whether Instagram is installed. On iPhone, the library's story code doesn't.

## What others do

- [Retro](https://mobbin.com/flows/793db4a9-d398-449e-9f5c-59792ba3aab1) fills in a recap and lets you change it.
- [Locket](https://mobbin.com/flows/39f98494-0904-471a-a95c-12715e5d911c) and [Lapse](https://mobbin.com/flows/ed7f9c93-9bee-4dc8-a36d-e0f8d7456e91) put their own look on it.
- [Once](https://mobbin.com/screens/8038e800-a56e-4bf6-942b-80964fa1d027), an event camera, has a Story button next to Save.
- [Spotify](https://mobbin.com/screens/f19fe4c3-cd4f-47d1-a112-7047c47e3d23) keeps the preview and the share buttons on one sheet.

## Not known yet

- Which designs we keep.
- How they look with real photos. The ones here are drawn, and real ones have faces near the edges.
- Whether blur, black and white, and the fonts survive the export on both phones.
- Whether Meta has to review the app for this. Its pages don't say.
- How long the export takes. A guess: under a second, plus 1 to 4 seconds of loading on mobile data.
