export const MAX_TITLE = 200;

/** A title is one line, and a space more or less in it isn't another title. */
export const cleanTitle = (text: string) => text.replace(/\s+/g, " ").trim();

/** Something to see. Spaces, marks and joiners alone, a filler letter or an empty braille cell show nothing. */
const VISIBLE = /[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u;

export const isVisible = (text: string) => VISIBLE.test(text);
