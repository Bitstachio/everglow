import { AccessLevel, NotificationType } from "generated/prisma/client";
import {
  EventAsSent,
  GALLERY_CLOSING_WINDOWS,
  NOTIFICATION_CATALOGUE,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_LOCALES,
  NotificationDataByType,
  notificationDefinitionOf,
  resolveNotificationLocale,
} from "./notification-catalogue";

/** What the sender read about the event; one that takes its course, seen by an organizer, unless told otherwise. */
const asSent = (event: Partial<EventAsSent> = {}): EventAsSent => ({
  access: AccessLevel.ORGANIZER,
  endedEarly: false,
  name: "Maya's 30th",
  ...event,
});

/** One sample per type, so every entry is rendered here. Add one with each new type. */
const SAMPLES: { [T in NotificationType]: NotificationDataByType[T] } = {
  TEST: { nonce: "n1" },
  REPORT_TO_CHECK: {
    eventId: "11111111-1111-1111-1111-111111111111",
    targetKey: "report:22222222-2222-2222-2222-222222222222",
  },
  PHOTO_HIDDEN: {
    eventId: "11111111-1111-1111-1111-111111111111",
    photoId: "22222222-2222-2222-2222-222222222222",
  },
  PHOTO_REMOVED: {
    eventId: "11111111-1111-1111-1111-111111111111",
    photoId: "22222222-2222-2222-2222-222222222222",
  },
  MEMBER_REMOVED: {
    eventId: "11111111-1111-1111-1111-111111111111",
    reportId: "33333333-3333-3333-3333-333333333333",
  },
  GALLERY_OPENED: { eventId: "11111111-1111-1111-1111-111111111111", until: "2026-11-14T04:59:59.999Z" },
  GALLERY_CLOSING: {
    eventId: "11111111-1111-1111-1111-111111111111",
    window: "1d",
    until: "2026-11-13T04:59:59.999Z",
  },
  NEW_PHOTOS: { eventId: "11111111-1111-1111-1111-111111111111" },
};

const cases = Object.values(NotificationType).flatMap((type) => NOTIFICATION_LOCALES.map((locale) => [type, locale]));

describe("NOTIFICATION_CATALOGUE", () => {
  it.each(cases)("%s renders short copy and an in-app link in %s", (type, locale) => {
    const rendered = notificationDefinitionOf(type as NotificationType).render(
      SAMPLES[type as NotificationType],
      locale as "en",
      asSent(),
    );

    expect(rendered.title.length).toBeGreaterThan(0);
    expect(rendered.body.length).toBeLessThanOrEqual(178);
    expect(rendered.url).toMatch(/^\//);
    // docs/voice.md: no exclamation marks.
    expect(`${rendered.title} ${rendered.body}`).not.toContain("!");
  });

  it("names the event only in the pushes about its schedule and new photos", () => {
    const naming = (name: string | null) =>
      Object.values(NotificationType).filter((type) => {
        const { title, body } = notificationDefinitionOf(type).render(SAMPLES[type], "en", asSent({ name }));
        expect(`${title} ${body}`).not.toMatch(/null|undefined/);
        return `${title} ${body}`.includes("Maya");
      });

    expect(naming("Maya's 30th")).toEqual([
      NotificationType.GALLERY_OPENED,
      NotificationType.GALLERY_CLOSING,
      NotificationType.NEW_PHOTOS,
    ]);
    expect(naming(null)).toEqual([]);
  });

  it.each(Object.values(NotificationType))("%s keys each recipient apart and fits the column", (type) => {
    const definition = notificationDefinitionOf(type);
    const a = definition.dedupeKey("11111111-1111-1111-1111-111111111111", SAMPLES[type]);
    const b = definition.dedupeKey("22222222-2222-2222-2222-222222222222", SAMPLES[type]);

    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(255);
  });

  it.each(Object.values(NotificationType))("%s accepts its sample and refuses data of another shape", (type) => {
    const definition = notificationDefinitionOf(type);

    expect(definition.isData(SAMPLES[type])).toBe(true);
    for (const wrong of [null, "text", 42, [], {}, { nonce: 1 }]) expect(definition.isData(wrong)).toBe(false);
  });

  it.each(Object.values(NotificationType))(
    "%s is sent for an event that is over only as a notice to the person",
    (type) => {
      const { channel, needsLiveEvent } = notificationDefinitionOf(type);

      expect(needsLiveEvent).toBe(channel !== "account");
    },
  );

  it.each(Object.values(NotificationType))(
    "%s goes to a channel the app creates, with a positive ttl if any",
    (type) => {
      const definition = notificationDefinitionOf(type);

      expect(NOTIFICATION_CHANNELS).toContain(definition.channel);
      if (definition.ttlSeconds !== undefined) expect(definition.ttlSeconds).toBeGreaterThan(0);
    },
  );

  it.each([
    [1, 0, "A report to check", "Open the event's reports to decide."],
    [20, 0, "20 reports to check", "Open the event's reports to decide."],
    [1, 1, "A report to check", "A photo is hidden until you review it."],
    [20, 3, "20 reports to check", "3 photos are hidden until you review them."],
  ])("says %p waiting reports and %p hidden photos", (waiting, hiddenPhotos, title, body) => {
    const { render } = NOTIFICATION_CATALOGUE.REPORT_TO_CHECK;

    expect(render({ ...SAMPLES.REPORT_TO_CHECK, waiting, hiddenPhotos }, "en", asSent())).toMatchObject({
      title,
      body,
    });
  });

  it("replaces an event's earlier report push, with a key Apple accepts", () => {
    const key = NOTIFICATION_CATALOGUE.REPORT_TO_CHECK.replaceKey?.(SAMPLES.REPORT_TO_CHECK) ?? "";

    expect(key).toBe(`reports:${SAMPLES.REPORT_TO_CHECK.eventId}`);
    expect(Buffer.byteLength(key)).toBeLessThanOrEqual(64);
    expect(NOTIFICATION_CATALOGUE.PHOTO_HIDDEN.replaceKey?.(SAMPLES.PHOTO_HIDDEN)).toBe(key);
  });

  describe("a notice that is only true for a while", () => {
    const eventId = "11111111-1111-1111-1111-111111111111";
    const until = "2026-11-13T04:59:59.999Z";

    it.each([NotificationType.GALLERY_OPENED, NotificationType.GALLERY_CLOSING])("%s is valid until then", (type) => {
      const definition = notificationDefinitionOf(type);

      expect(definition.validUntil?.({ eventId, window: "1d", until })).toEqual(new Date(until));
      // Rows queued before `until` was added.
      expect(definition.isData({ eventId, window: "1d" })).toBe(true);
      expect(definition.validUntil?.({ eventId, window: "1d" })).toBeUndefined();
      for (const wrong of ["soon", 5, null]) {
        expect(definition.isData({ eventId, window: "1d", until: wrong })).toBe(false);
      }
    });
  });

  it.each([
    [AccessLevel.ORGANIZER, "“Maya's 30th.” Add photos as you take them."],
    [AccessLevel.PARTICIPANT, "“Maya's 30th.” Add photos as you take them."],
    [AccessLevel.VIEWER, "“Maya's 30th.” See the photos as people add them."],
  ])("asks for photos when an event opens only from people who can add them: %s", (access, body) => {
    const { render } = NOTIFICATION_CATALOGUE.GALLERY_OPENED;

    expect(render({ eventId: "e1" }, "en", asSent({ access }))).toEqual({
      title: "An event is open",
      body,
      url: "/events/e1",
    });
  });

  it.each([NotificationType.PHOTO_REMOVED, NotificationType.MEMBER_REMOVED])(
    "opens the event from %s only for someone who is in it",
    (type) => {
      const { render } = notificationDefinitionOf(type);

      expect(render({ eventId: "e1" }, "en", asSent({ access: null })).url).toBe("/");
      expect(render({ eventId: "e1" }, "en", asSent({ access: AccessLevel.VIEWER })).url).toBe("/events/e1");
    },
  );

  it.each([
    [undefined, "One of your photos was removed", "It's no longer in the event."],
    [1, "One of your photos was removed", "It's no longer in the event."],
    [3, "3 of your photos were removed", "They're no longer in the event."],
  ])("says how many of someone's photos were removed: %s", (photos, title, body) => {
    const { render } = NOTIFICATION_CATALOGUE.PHOTO_REMOVED;

    expect(render({ eventId: "e1", photoId: "p1", photos }, "en", asSent({ access: null }))).toEqual({
      title,
      body,
      url: "/",
    });
  });

  it("tells someone they were removed without saying an organizer did it, since a moderator can have", () => {
    const { render } = NOTIFICATION_CATALOGUE.MEMBER_REMOVED;

    expect(render({ eventId: "e1", reportId: "r1" }, "en", asSent({ access: null }))).toEqual({
      title: "You were removed from an event",
      body: "Only an organizer can let you back in.",
      url: "/",
    });
  });

  it.each(["1d", "today"] as const)("says that an organizer ended the event instead: %s", (window) => {
    const { render } = NOTIFICATION_CATALOGUE.GALLERY_CLOSING;

    expect(render({ eventId: "e1", window }, "en", asSent({ access: AccessLevel.VIEWER, endedEarly: true }))).toEqual({
      title: "An event ended early",
      body: "“Maya's 30th.” Save the photos you want now.",
      url: "/events/e1",
    });
  });

  it.each(
    GALLERY_CLOSING_WINDOWS.flatMap((window) => [false, true].map((endedEarly) => [window, endedEarly] as const)),
  )("names no hour or part of the day, which differ with the time zone: %s, ended early: %s", (window, endedEarly) => {
    const { title, body } = NOTIFICATION_CATALOGUE.GALLERY_CLOSING.render(
      { eventId: "e1", window },
      "en",
      asSent({ access: AccessLevel.VIEWER, endedEarly }),
    );

    expect(`${title} ${body}`).not.toMatch(/night|evening|morning|noon|\bhours?\b|\d:\d/i);
  });

  it("names the day a gallery closes, with a key for each of its reminders", () => {
    const { render, dedupeKey } = NOTIFICATION_CATALOGUE.GALLERY_CLOSING;
    const eventId = "e1";

    expect(
      GALLERY_CLOSING_WINDOWS.map(
        (window) => render({ eventId, window }, "en", asSent({ access: AccessLevel.VIEWER })).title,
      ),
    ).toEqual(["An event closes today", "An event closes tomorrow", "An event closes in 7 days"]);
    // True under review too: the photos are kept then, but nobody sees them any more.
    for (const window of GALLERY_CLOSING_WINDOWS) {
      expect(render({ eventId, window }, "en", asSent({ access: AccessLevel.VIEWER })).body).toBe(
        "“Maya's 30th.” Save the photos you want.",
      );
    }
    // The keys already stored for "1d" and "7d" keep working.
    expect(GALLERY_CLOSING_WINDOWS.map((window) => dedupeKey("u1", { eventId, window }))).toEqual([
      "gallery_closing:today:e1:u1",
      "gallery_closing:1d:e1:u1",
      "gallery_closing:7d:e1:u1",
    ]);
  });

  it.each([
    [1, false, AccessLevel.PARTICIPANT, "An event has 1 photo", "“Maya's 30th.” Add yours."],
    [34, false, AccessLevel.PARTICIPANT, "An event has 34 photos", "“Maya's 30th.” Add yours."],
    [34, false, AccessLevel.ORGANIZER, "An event has 34 photos", "“Maya's 30th.” Add yours."],
    [34, true, AccessLevel.PARTICIPANT, "An event has 34 photos", "“Maya's 30th.” See what others added."],
    [34, false, AccessLevel.VIEWER, "An event has 34 photos", "“Maya's 30th.” Have a look."],
    // Added some, then may only look.
    [34, true, AccessLevel.VIEWER, "An event has 34 photos", "“Maya's 30th.” Have a look."],
  ])("says %p photos, own among them: %p, to %s", (photos, addedOwn, access, title, body) => {
    const { render } = NOTIFICATION_CATALOGUE.NEW_PHOTOS;

    expect(render({ eventId: "e1", photos, addedOwn }, "en", asSent({ access }))).toEqual({
      title,
      body,
      url: "/events/e1",
    });
  });

  it("tells each person about an event's new photos once, on one line that Apple's limit allows", () => {
    const { dedupeKey, replaceKey } = NOTIFICATION_CATALOGUE.NEW_PHOTOS;

    // The photos counted don't make it another occasion.
    expect(dedupeKey("u1", { eventId: "e1", photos: 3 })).toBe("new_photos:1:e1:u1");
    expect(dedupeKey("u1", { eventId: "e1", photos: 9 })).toBe("new_photos:1:e1:u1");
    const key = replaceKey?.(SAMPLES.NEW_PHOTOS) ?? "";
    expect(key).toBe(`new_photos:${SAMPLES.NEW_PHOTOS.eventId}`);
    expect(Buffer.byteLength(key)).toBeLessThanOrEqual(64);
  });

  it("keeps TEST on the account channel with no ttl, so a test reaches a phone that was off", () => {
    expect(NOTIFICATION_CATALOGUE.TEST.channel).toBe("account");
    expect(NOTIFICATION_CATALOGUE.TEST.ttlSeconds).toBeUndefined();
  });
});

describe("resolveNotificationLocale", () => {
  it.each([
    ["en-CA", "en"],
    ["EN_us", "en"],
    ["en", "en"],
    ["fr-CA", "en"],
    ["", "en"],
    [null, "en"],
    [undefined, "en"],
  ])("picks copy for %p: %p", (tag, locale) => {
    expect(resolveNotificationLocale(tag)).toBe(locale);
  });
});
