/** Also holds what the browser won't store. The key then lasts until the page is reloaded. */
const kept = new Map<string, string>();

const nameOf = (form: string) => `request:${form}`;

const readStored = (form: string) => {
  try {
    return sessionStorage.getItem(nameOf(form));
  } catch {
    return null;
  }
};

/**
 * The random key this form is sent with. The same one for every try, also after a reload, because the first try may have
 * been saved and only its answer lost: the server then answers with what that one made. Name a form as its draft is
 * named (use-draft.ts), and call this when it is sent.
 */
export const requestKeyFor = (form: string) => {
  const key = kept.get(form) ?? readStored(form) ?? crypto.randomUUID();
  kept.set(form, key);
  try {
    sessionStorage.setItem(nameOf(form), key);
  } catch {
    // Storage is off or full.
  }
  return key;
};

/** Call it when it is clear what became of the form, or when it is thrown away. What is sent next is something new. */
export const forgetRequestKey = (form: string) => {
  kept.delete(form);
  try {
    sessionStorage.removeItem(nameOf(form));
  } catch {
    // Then it was never stored either.
  }
};
