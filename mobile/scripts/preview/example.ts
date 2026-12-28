import { buildEvent } from "../../features/events/testing/fixtures";
import type { Scenario } from "./record";

// An example to copy: someone starts an event. Run it with `pnpm preview run scripts/preview/example.ts`.
const scenario: Scenario = {
  api: ({ method, path, world }) => {
    if (method !== "POST" || path !== "/events") return undefined;
    const event = buildEvent({ id: "event-new", title: "Street supper" });
    world.events.push(event);
    return { data: event, status: 201 };
  },
  setup: async (app) => {
    await app.see("Weekend meetup");
    await app.picture("home");
    await app.open("/events/create");
    await app.see("Create the event");
    await app.pause(800);
  },
  play: async (app) => {
    await app.pause(400);
    await app.tap("Event name");
    await app.type("Street supper");
    await app.pause(300);
    await app.picture("create-filled");
    await app.tap("Create the event");
    await app.pause(2000);
    await app.picture("created");
  },
};

export default scenario;
