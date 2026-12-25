// The parser hands everything to its extensions as `this`, which an arrow function doesn't get.
/* eslint-disable no-restricted-syntax */
import "server-only";
import type { Extension as FromMarkdown } from "mdast-util-from-markdown";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { blockQuote, codeText, htmlText, list } from "micromark-core-commonmark";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import type {
  Code,
  Construct,
  ConstructRecord,
  ContainerState,
  Extension,
  State,
  Tokenizer,
} from "micromark-util-types";
import type { Spend } from "@/features/work/markdown-limits";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    address: "address";
  }
}

const is = (code: Code, pattern: RegExp) => code !== null && code >= 0 && pattern.test(String.fromCharCode(code));

/** Line ends and tabs are negative numbers here. */
const isEnd = (code: Code) => code === null || code <= 32 || is(code, /[\s<`]/);

/** At the end of an address these belong to the sentence around it. */
const isTrail = (code: Code) => is(code, /[!"'),.:;?*_~]/);

/**
 * Reads a bare "https://example.com/a" as one piece, so that the underscores in "/__tests__/" stay what they are. It
 * goes over each character at most twice. The extension everyone uses for this, a part of remark-gfm, looks again from
 * every character, and one address with fifty thousand question marks kept the server busy for twenty seconds.
 */
const tokenizeAddress: Tokenizer = (effects, ok, nok) => {
  // Brackets that were opened inside the address close inside it: "(see https://example.com/a_(b))".
  let round = 0;
  let square = 0;
  const isOver = (code: Code) => isEnd(code) || (square === 0 && is(code, /\]/));
  const isLoose = (code: Code) => isTrail(code) && !(round > 0 && is(code, /\)/));

  const read =
    (word: string, next: State): State =>
    (code) => {
      if (code === null || String.fromCharCode(code).toLowerCase() !== word[0]) return nok(code);
      effects.consume(code);
      return word.length > 1 ? read(word.slice(1), next) : next;
    };

  const done: State = (code) => {
    effects.exit("address");
    return ok(code);
  };

  /** All the punctuation in a row, if the address goes on behind it. */
  const tokenizePunctuation: Tokenizer = (run, goesOn, stops) => {
    const next: State = (code) => {
      if (isOver(code)) return stops(code);
      if (!isLoose(code)) return goesOn(code);
      run.consume(code);
      return next;
    };
    return next;
  };

  const inside: State = (code) => {
    if (isOver(code)) return done(code);
    if (isLoose(code)) return effects.attempt({ tokenize: tokenizePunctuation, partial: true }, inside, done)(code);
    if (is(code, /\(/)) round++;
    if (is(code, /\)/)) round--;
    if (is(code, /\[/)) square++;
    if (is(code, /\]/)) square--;
    effects.consume(code);
    return inside;
  };

  const host: State = (code) => (is(code, /[\p{L}\p{N}[]/u) ? inside(code) : nok(code));
  const afterHttp: State = (code) => (is(code, /s/i) ? read("s://", host) : read("://", host))(code);

  return (code) => {
    effects.enter("address");
    return read("http", afterHttp)(code);
  };
};

const address = {
  name: "address",
  tokenize: tokenizeAddress,
  previous: (code: Code) => !is(code, /[\p{L}\p{N}_]/u),
};

const addresses: Extension = { text: { [72]: address, [104]: address } };

const addressesFromMarkdown: FromMarkdown = {
  enter: {
    address(token) {
      // A link can't hold another one, so in "[https://a.example](https://b.example)" it is only text.
      const isInLink = this.stack.some(({ type }) => type === "link");
      this.enter(isInLink ? { type: "text", value: "" } : { type: "link", url: "", children: [] }, token);
    },
  },
  exit: {
    address(token) {
      const value = this.sliceSerialize(token);
      const node = this.stack.at(-1);
      if (node?.type === "text") node.value = value;
      if (node?.type === "link") Object.assign(node, { url: value, children: [{ type: "text", value }] });
      this.exit(token);
    },
  },
};

/** How many lists, quotes and footnotes may be open inside each other. */
const MAX_OPEN = 20;

/**
 * Stops the parser when a text opens too many of these inside each other. On every line it goes through all that are
 * open, also on an empty one, so three thousand in each other and three thousand empty lines took it fifteen seconds.
 * There are too many ways to write a nested list to look for them in the text. Here the parser itself says what is open.
 * It also counts what it does again for each line, which grows with the square of the text.
 */
const limitContainers = (spend: Spend) => {
  const open = new Set<ContainerState>();
  let last: { at: number; state: ContainerState } | undefined;

  return (container: Construct): Construct => ({
    ...container,
    tokenize(effects, ok, nok) {
      const at = this.now().offset;
      const state = this.containerState!;
      // The parser looks whether something opens here, and then reads the same place again to open it.
      if (last?.at === at) open.delete(last.state);

      const opened: State = (code) => {
        last = { at, state };
        if (open.add(state).size > MAX_OPEN) throw new Error("This text is nested too deeply to read.");
        return ok(code);
      };
      return container.tokenize.call(this, effects, opened, nok);
    },
    continuation: container.continuation && {
      ...container.continuation,
      tokenize(effects, ok, nok) {
        const above = this.events.findLast(([, token]) => token._tokenizer)?.[1]._tokenizer;
        const ended: State = (code) => {
          // The line may still belong to the text above. To find out, all that this became is looked through.
          spend("work", 3 * (above?.events.length ?? 0));
          return nok(code);
        };
        return container.continuation!.tokenize.call(this, effects, ok, ended);
      },
    },
    exit(effects) {
      open.delete(this.containerState!);
      container.exit?.call(this, effects);
    },
  });
};

const DIGITS = Array.from({ length: 10 }, (_, digit) => 48 + digit);

/** The lists and quotes of Markdown itself. They come before the parser's own, which then find nothing more to open. */
const containers: Extension = {
  document: Object.fromEntries([...[42, 43, 45, ...DIGITS].map((code) => [code, list]), [62, blockQuote]]),
};

/**
 * HTML and code in a line, in place of the parser's own. Each "<!--" and each "`" is read to the end of its text when
 * nothing closes it, and the next one again.
 */
const readAhead = (spend: Spend): Extension => {
  const counted = (construct: Construct, name: string): Construct => ({
    ...construct,
    name,
    tokenize(effects, ok, nok) {
      const from = this.now().offset;
      const none: State = (code) => {
        spend("work", 16 * (this.now().offset - from));
        return nok(code);
      };
      return construct.tokenize.call(this, effects, ok, none);
    },
  });
  return {
    disable: { null: ["htmlText", "codeText"] },
    text: { [60]: counted(htmlText, "html"), [96]: counted(codeText, "code") },
  };
};

const mapConstructs = (constructs: ConstructRecord = {}, change: (construct: Construct) => Construct) =>
  Object.fromEntries(
    Object.entries(constructs).map(([code, found]) => [code, [found].flat().map((one) => change(one!))]),
  );

/** The part of a Markdown parser that a plugin can add to. */
type Parser = { data: () => object };

/**
 * What GitHub adds to Markdown: tables, struck out text, checklists, footnotes, and links from bare addresses. Not from
 * "www.example.com" or an email address.
 */
export const gitHubSyntax = function (this: Parser, spend: Spend) {
  const limit = limitContainers(spend);
  Object.assign(this.data(), {
    micromarkExtensions: [
      gfmTable(),
      gfmStrikethrough(),
      gfmTaskListItem(),
      ...[gfmFootnote(), containers].map((one) => ({ ...one, document: mapConstructs(one.document, limit) })),
      addresses,
      readAhead(spend),
    ],
    fromMarkdownExtensions: [
      gfmTableFromMarkdown(),
      gfmStrikethroughFromMarkdown(),
      gfmTaskListItemFromMarkdown(),
      gfmFootnoteFromMarkdown(),
      addressesFromMarkdown,
    ],
  });
};
