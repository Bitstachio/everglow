import { File, Paths } from "expo-file-system";

/**
 * What the next launch needs to know about the sign-in, whatever else is saved:
 * who signed in last on this phone (Auth0's subject), or that someone chose to
 * use another account, so the next sign-in shows the login page.
 */
type SignInNote = { signedInAs?: string; showLoginPage?: boolean };

const noteFile = () => new File(Paths.document, "sign-in.json");

/** A note the disk didn't take: it counts until the app closes. */
let unsaved: SignInNote | null = null;

const readNote = (): SignInNote => {
  if (unsaved) return unsaved;
  try {
    const file = noteFile();
    return (file.exists ? (JSON.parse(file.textSync()) as SignInNote | null) : null) ?? {};
  } catch {
    return {};
  }
};

const removeNote = () => {
  unsaved = null;
  try {
    const file = noteFile();
    if (file.exists) file.delete();
  } catch {
    // The next note overwrites it.
  }
};

const writeNote = (note: SignInNote) => {
  try {
    noteFile().write(JSON.stringify(note));
    unsaved = null;
  } catch {
    // No note is better than an old one: the launch then waits to hear who is signed in.
    removeNote();
    unsaved = note;
  }
};

/** Who signed in last, for a launch that Auth0 can't tell yet. */
export const lastSignedInAs = (): string | undefined => readNote().signedInAs;

/** `sub` is signed in. The login page was shown, if someone had asked for it. */
export const noteSignedIn = (sub: string) => {
  if (lastSignedInAs() !== sub) writeNote({ signedInAs: sub });
};

/** The account left this phone. A login page that was asked for still shows. */
export const forgetSignedIn = () => {
  if (lastSignedInAs() !== undefined) removeNote();
};

/** The next sign-in shows the login page, also after a restart. */
export const askForLoginPage = () => writeNote({ showLoginPage: true });

export const asksForLoginPage = (): boolean => readNote().showLoginPage === true;
