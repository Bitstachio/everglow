# Bottom sheets

How bottom sheets are structured and behave in the Everglow mobile app: which kinds exist, what each one contains, and how each one closes.

The sections above the implementation are the UI and UX. They do not name components. How to build a sheet is in [Implementation](#implementation). Sizes, spacing, and type come from [UI scale](./ui-scale.md); wording comes from [Voice](../../docs/voice.md).

## Principles

1. **The kind follows the job.** A sheet is one of three kinds, chosen by what the person is doing, not by how the content looks.
2. **Every sheet closes the same way.** Tapping the dimmed area, swiping down, tapping the grabber, and Android back dismiss every sheet. No sheet adds a close button.
3. **Dismissing is always safe.** Closing a sheet by any route never performs its action.
4. **One sheet at a time.** A sheet never opens on top of another sheet.
5. **A header says only what the screen does not.** No header exists just to fill space or to hold a close button.

## When to use a bottom sheet

Use a bottom sheet for a short interaction that belongs to the screen behind it and returns to that screen when it ends.

Use a full screen instead when:

- the content regularly needs more than the sheet's maximum height
- the flow goes more than one step deep
- the person types more than a line or two that would be painful to lose
- the person needs to move between it and other parts of the app

Do not use a bottom sheet for passive feedback (something saved, something sent) or for a field's validation error.

## The three kinds

|                  | Action sheet                    | Confirm sheet                          | Task sheet                          |
| ---------------- | ------------------------------- | -------------------------------------- | ----------------------------------- |
| The person is    | Picking one action to run       | Agreeing to one action, or backing out | Changing values, then applying them |
| Header           | None, or a context header       | Title that asks the question           | Title                               |
| Body             | Action rows                     | What will happen                       | Controls                            |
| Actions          | None (the rows are the actions) | The action, then the way out           | Apply, optionally Reset             |
| Labelled exit    | None                            | The way-out button                     | None                                |
| Dismissing means | Nothing happens                 | Same as the way-out button             | The draft is thrown away            |

To choose a kind:

1. The person picks one of several actions and the sheet is finished: **action sheet**.
2. The person is asked to agree to one specific action, or told its consequence: **confirm sheet**.
3. The person changes one or more values and then applies them: **task sheet**.
4. None of these fit: it is probably a full screen, or one of the cases in [Not covered yet](#not-covered-yet).

## Behavior every sheet shares

### Dismissal

Every sheet can be dismissed by all of these, and they all have the same result:

- tapping the dimmed area outside the sheet
- swiping the sheet down
- tapping the grabber
- the Android system back button or gesture (except inside a nested step, where it goes back one step)

A grabber sits at the top center of every sheet. It shows that the sheet can be swiped away and is itself a button that closes the sheet, so nobody has to swipe.

No sheet has a close button. Closing is the same on every kind, so a person who learns it once can use it everywhere.

A sheet must never be closable only by a gesture. The dimmed area and the grabber are always available as taps.

### While an action is running

When an action started from the sheet is in progress (deleting, leaving, saving):

- the button that was pressed shows progress, and every other control is disabled
- all dismissal is blocked until the action finishes
- on success the sheet closes
- on failure the sheet stays open and shows the error inside the sheet, with the action available to retry

### Size and scrolling

- A sheet is as tall as its content, up to about 90% of the screen height, so the screen behind stays visible at the top.
- When the content is taller than that, the body scrolls. The header and the buttons stay visible. The rows of a menu are its content, so they scroll.
- Actions sit at the bottom of the sheet, after the content.
- The sheet respects the bottom safe area.
- When the keyboard opens, the sheet rises above it and its primary action stays visible.

### One sheet at a time

- When one sheet leads to another (a menu row that needs confirmation), the second replaces the first. The person sees one sheet, never a stack.
- System UI that a sheet triggers (a share dialog, a permission prompt, a photo picker) opens only after the sheet has fully closed.

### Motion

The sheet slides up from the bottom edge while the background dims, and reverses on close. It travels its own height, so it starts to show at once. The background clears as the sheet is dragged down, and a flick closes it at the finger's speed. When the device asks for reduced motion, it fades instead.

### Accessibility

- Every sheet has an accessible name, including sheets with no visible title.
- While a sheet is open, a screen reader cannot reach the screen behind it.
- Focus moves into the sheet when it opens and returns to the control that opened it when it closes.
- The dimmed area and the grabber are announced as buttons that close the sheet.
- Every row and button is a full-size touch target.
- Meaning is never carried by color alone. A destructive action is also identified by its wording and its position.

## Action sheet

A short menu of things to do to one item. Tapping a row runs that action and closes the sheet.

### Header

No header by default. The rows start at the top of the sheet.

Add a **context header** only when the screen behind the sheet does not make it obvious what the actions apply to. The usual case is a menu opened from one row in a list, where several similar items are visible.

- A context header identifies the item: its picture or avatar, its name, and at most one line of supporting detail.
- A context header is not a generic title. Never use "Options", "More actions", or a repeat of the label on the button that opened the menu.
- A menu opened from a screen that shows a single item (an event page, a photo viewer) needs no header.

### Rows

- Each row is one action: a label and an icon. The same action uses the same icon everywhere in the app.
- A label starts with a verb and names the object when that removes doubt ("Delete Sam's photo", not "Delete").
- A label fits on one line. A long name or large text takes a second one; it is never cut off.
- Order rows from most used to least used. Destructive actions come last.
- Destructive actions use the danger color.
- An action the person cannot take is left out, not shown and disabled. A dimmed row only ever means disabled; available actions are never dimmed.
- Keep a menu to about seven rows. A longer list needs rethinking, not scrolling.
- Rows are actions only. A sheet with toggles, selections, or inputs is a task sheet.

### Destructive actions

A row that is destructive, irreversible, or affects other people never acts on tap. It replaces the menu with a confirm sheet.

### Closing

Dismissal only. There is no Cancel row, because there is nothing to decide and nothing to lose.

## Confirm sheet

A question about one action, asked before it happens.

Use a confirm sheet when an action is destructive, irreversible, affects other people, or has a consequence worth stating first. Do not confirm an action that is trivial or easily undone; let it happen and offer undo where that makes sense.

### Header

- A title that asks the question and names the action and its object: "Delete 3 photos?", "Leave this event?". Never "Are you sure?".
- Optionally one short line above the title saying what the question is about.
- No back button.

### Body

- One or two sentences saying what will happen, in plain words. Say so when it cannot be undone.
- At most one choice that changes how the action runs, such as a single checkbox or a short set of options. More than that makes it a task sheet.

### Actions

Two full-width buttons, stacked:

1. **The action**, first. Its label is the verb, with the count or object when useful ("Delete 3", "Leave event"). Never "OK", "Yes", or "Confirm". It uses the danger style when the action is destructive.
2. **The way out**, second. Its label is "Cancel", or what staying means when that is clearer ("Keep editing").

There is exactly one action and one way out. The order never changes, so the same position always means the same thing.

### Notice

A confirm sheet with a single button is a notice: it tells the person about something that has already happened and needs acknowledging. Its one button closes the sheet. Use it rarely.

### Closing

Dismissing does exactly what the way-out button does. After a confirm sheet reached from a menu is cancelled, the person returns to the screen, not to the menu.

Never follow one confirm sheet with another.

## Task sheet

A small workspace for changing values and applying them: filters, sorting, a short set of options.

### Header

- A title naming the task.
- Inside a nested step, a back button to the left of the title. It returns to the first view and does not close the sheet.

The same task has the same title wherever it appears. Titles use sentence case.

### Body

Controls, grouped under short labels when there is more than one group.

### Actions

At the bottom of the sheet:

- **The primary action** applies the changes and closes the sheet. Its label says what it does ("Apply", "Save").
- **Reset** is optional. It returns every control to its default and leaves the sheet open, so the person can still apply or close.

When both are shown they sit side by side, Reset on the left and the primary action on the right.

### Draft and closing

- Changes inside a task sheet are a draft. Nothing takes effect until the primary action is pressed.
- Every form of dismissal throws the draft away and closes the sheet.
- Reopening the sheet shows what is currently applied, never an abandoned draft.

### Nested steps

A task sheet may open one step for a choice that needs its own list, such as picking people from a long list. Steps go one level deep at most.

- The step replaces the content of the same sheet. The title changes to name the step and a back button appears.
- Choices made in a step join the draft as they are made. The step has nothing of its own to apply. Picking a day is the exception: the calendar's Set button puts the day in the draft, and Back keeps the day from before.
- Back returns to the first view and keeps the choices. A "Done" button in a step, if shown, does the same as back.
- The Android system back button goes back one step. From the first view it dismisses the sheet.
- Every form of dismissal throws away the whole draft, including choices made in the step. The back button does not.

## Do not

| Do not                                                    | Why                                                                                           |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Put a close button on a sheet                             | The grabber, the dimmed area, a swipe, and system back already close every sheet the same way |
| Give an action sheet a generic title                      | It repeats the button that opened it and pushes the rows away from the thumb                  |
| Dim an action that is available                           | Dimmed means disabled                                                                         |
| Run a destructive action straight from a menu row         | It needs a confirm sheet                                                                      |
| Label a confirm button "OK", "Yes", or "Confirm"          | The label must say what will happen                                                           |
| Open a sheet on top of another sheet                      | Replace the content instead                                                                   |
| Let dismissal work differently from one sheet to the next | A gesture that works on one sheet and not another reads as broken                             |
| Make a sheet closable only by swiping                     | Not everyone can swipe, and not everyone knows to                                             |
| Apply a task sheet's changes on dismissal                 | Dismissing is always the safe outcome                                                         |

## Not covered yet

Sheets that hold a single picker or a single input (choosing a date, choosing a duration, pasting a link) are not designed as one of the three kinds yet. They open as `kind="confirm"` so they get no sheet chrome, and their content still owns the header. Do not copy them when building a new sheet.

## Review checklist

- [ ] The sheet is one of the three kinds, and the kind matches what the person is doing
- [ ] It has a grabber, and it closes by outside tap, swipe, grabber tap, and Android back
- [ ] No sheet has a close button
- [ ] Dismissing never performs the action or applies a draft
- [ ] Dismissal is blocked while the sheet's action is running, and an error keeps the sheet open
- [ ] Action sheet: a context header only when the target is not evident; destructive rows last, in the danger color, leading to a confirm sheet; no dimmed available rows
- [ ] Confirm sheet: the title names the action and object; the action button comes first and is labelled with its verb; the way out comes second
- [ ] Task sheet: a title; changes are a draft until applied; back in a nested step keeps the choices
- [ ] No sheet opens over another sheet
- [ ] The sheet has an accessible name, and focus returns to the control that opened it

## Implementation

One shell draws every sheet. The kind decides the header, and nothing else.

`BottomSheet` in `mobile/components/ui/bottom-sheet/bottom-sheet.tsx`. Pass `kind`.

| `kind`      | Required besides `visible`, `onClose`, and `children` | Header the shell draws                                                               |
| ----------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `"task"`    | `title`                                               | Title, and a back button when this sheet has a nested step                           |
| `"confirm"` | `accessibilityLabel`                                  | None. The question and the consequence are `children`; `DialogCard` adds the buttons |
| `"action"`  | `accessibilityLabel`                                  | None. Rows, and a context header when the target is not obvious, are `children`      |

`accessibilityLabel` is the sheet's name for assistive tech. On a task sheet the visible title is that name. On a confirm or action sheet it is not shown.

Shared on every kind:

- Grabber at the top. Tap it, or drag the sheet down, to dismiss. The dimmed area and Android back dismiss too. A short drag brings the sheet back up.
- The sheet drags from anywhere on it, except where the content scrolls: a body taller than the sheet may be, or a nested step (`onBack`), which has its own list. There only the top of the sheet drags.
- The shell caps the height and scrolls what is under the header. Pass the actions as `footer` when the content can get that tall, on a small phone or with large text: they stay in view, and the content fades out above them while there is more below. A dialog puts them there itself: `DialogCard` asks for `actions`, and other content wraps its buttons in `SheetFooter`. The Save of a typed text goes there as well: `SettingsTextEdit` does it. Buttons left in `children` scroll with the rest; only Paste an invite, a single line with its button, does that. Why the last try failed goes in the footer too, above the buttons, so that it is never out of view. What is wrong with a typed text goes right under its field instead, in room kept for it. The shell also lifts the sheet above the keyboard, so content with an input needs no `KeyboardAvoidingView`.
- A sheet stands on the bottom of the screen, so when its height changes everything in it moves. Content that is tapped again and again, such as a calendar whose notes follow the day, calls `keepHeight` from `useSheetRoom()`: the sheet then keeps its height until it closes, and what no longer fits scrolls above the footer.
- A sheet belongs to its page. While another page is in front, such as one opened from a notification, the sheet is set aside, and it is back in its place with the page (`PageModal`, which the photo viewer and the crop use too). Anything of the phone that opens over it, such as the share sheet, goes through `overModals` (`lib/phone-sheet.ts`). Its content is mounted again then, so keep what a person types or chooses in the screen or its hook, never in a component inside the sheet.
- `onClosed` runs after the sheet has fully gone. Use it before opening a system picker or another screen.
- `dismissible={false}` while an action from the sheet is running. Scrim, grabber, swipe, and system back then do nothing. Disable the buttons in the body yourself.
- `waitsToSettle` on a confirm sheet for something that can't be undone, such as deleting an account or an event. Taps in the sheet count only once it stands still: it slides up under the finger that opened it, so a double tap could answer the question by accident. Leave it out everywhere else, so sheets don't feel slow.
- On a task sheet, `onBack` is system back and the caret. The scrim, grabber, and swipe still call `onClose`.
- Spacing and the grabber follow [UI scale](./ui-scale.md#sheets-and-modal-panels). With reduced motion the sheet fades instead of sliding.
- Do not mount a second `BottomSheet` over an open one. Swap `children` (a menu becoming a confirm, a task opening its one nested step).

```tsx
<BottomSheet visible={open} onClose={close} kind="task" title="Filter" footer={<Button title="Apply" onPress={apply} />}>
  {/* controls */}
</BottomSheet>

<BottomSheet visible={open} onClose={cancel} kind="confirm" accessibilityLabel="Delete 3 photos?">
  {/* question, consequence, action button, then the way out */}
</BottomSheet>

<BottomSheet visible={open} onClose={close} kind="action" accessibilityLabel="Event actions">
  {/* rows */}
</BottomSheet>
```

The shell does not check the rules that live in the content: draft versus apply, where a destructive row sits, or the order of a confirm's buttons. Those stay with the screen.

When one screen swaps an action sheet for a confirm (a menu row that needs asking), keep one `BottomSheet` in the tree and change `kind` and `children`. Do not mount a second sheet over the first.
