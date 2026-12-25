import "server-only";
import Link from "next/link";
import type { ReactNode } from "react";
import ReactMarkdown, { type ExtraProps, type Options } from "react-markdown";
import { BoxLook, boxPlace } from "@/features/work/box-look";
import { allowTexts, effortOf, type Spend } from "@/features/work/markdown-limits";
import {
  keepLineBreaks,
  limitDepth,
  limitSize,
  linkMentions,
  markBoxes,
  type Mentions,
} from "@/features/work/markdown-plugins";
import { gitHubSyntax } from "@/features/work/markdown-syntax";
import { TickBox } from "@/features/work/tick-box";

type Element = NonNullable<ExtraProps["node"]>;

/** Everything else, such as `javascript:`, a page of this dashboard or an address without a protocol, isn't a link. */
const SAFE_URL = /^(https?:\/\/|mailto:)/i;

const link = "text-blue-900 underline underline-offset-2 wrap-anywhere hover:text-gray-1000";

const OutsideLink = ({ href, children }: { href: string | undefined; children: ReactNode }) =>
  href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={link}>
      {children}
    </a>
  ) : (
    <>{children}</>
  );

/** All one size, and below the title of the card they are in. */
const Heading = ({ children }: { children?: ReactNode }) => <h3 className="font-semibold">{children}</h3>;

const itemWithBox = (box: ReactNode, children: ReactNode) => (
  <li className="relative -ml-5 list-none pl-6.5">
    {box}
    {children}
  </li>
);

/** A picture of its box, which is ticked by editing the text. */
const withPicture = ({ properties }: Element, children: ReactNode) =>
  itemWithBox(
    <span role="img" aria-label={properties.dataBox ? "Done:" : "To do:"} className={boxPlace}>
      <BoxLook isChecked={Boolean(properties.dataBox)} />
    </span>,
    children,
  );

const withTickBox = (node: Element, children: ReactNode) => {
  const { dataBoxAt: at, dataBoxLabel: label } = node.properties;
  return at ? itemWithBox(<TickBox at={Number(at)} label={String(label)} />, children) : withPicture(node, children);
};

const componentsWith = (drawBox: typeof withPicture): Options["components"] => ({
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
  a: ({ href, title, children, node }) =>
    node?.properties.dataMention === undefined ? (
      <OutsideLink href={href}>{children}</OutsideLink>
    ) : (
      <Link href={href ?? ""} title={title} prefetch={false} className={link}>
        {children}
      </Link>
    ),
  // Loading a picture from another site would tell that site who is reading, so it is only a link to it.
  img: ({ src, alt }) => (
    <OutsideLink href={typeof src === "string" ? src : undefined}>Image{alt ? `: ${alt}` : ""}</OutsideLink>
  ),
  // The item draws its own box.
  input: () => null,
  // Without the ids and labels of footnotes, which would repeat with every comment on the page.
  li: ({ children, node }) => (node?.properties.dataBox === undefined ? <li>{children}</li> : drawBox(node, children)),
  section: ({ children }) => <section className="flex flex-col gap-2">{children}</section>,
  table: ({ children }) => (
    <div role="region" aria-label="Table" tabIndex={0} className="overflow-x-auto rounded-table ring-1 ring-gray-400">
      <table className="w-full text-left wrap-break-word [&_a]:wrap-break-word [&_td]:border-t [&_td]:border-gray-400 [&_td]:px-3 [&_td]:py-2 [&_th]:bg-background-subtle [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
        {children}
      </table>
    </div>
  ),
});

const components = componentsWith(withPicture);
const tickable = componentsWith(withTickBox);

const blocks =
  "flex min-w-0 flex-col gap-3 text-pretty wrap-anywhere [&_ul]:list-disc [&_ol]:list-decimal [&_:is(ul,ol)]:flex [&_:is(ul,ol)]:flex-col [&_:is(ul,ol)]:gap-1.5 [&_:is(ul,ol)]:pl-5 [&_li>:is(ul,ol,pre)]:mt-1.5 [&_li>p+p]:mt-1.5 [&_blockquote]:flex [&_blockquote]:flex-col [&_blockquote]:gap-2 [&_blockquote]:border-l-2 [&_blockquote]:border-gray-500 [&_blockquote]:pl-3 [&_blockquote]:text-gray-900 [&_hr]:border-gray-400 [&_code]:rounded-[4px] [&_code]:bg-gray-100 [&_code]:px-1.25 [&_code]:py-px [&_code]:font-mono [&_code]:text-[13px] [&_pre]:rounded-table [&_pre]:bg-background-subtle [&_pre]:p-3 [&_pre]:whitespace-pre-wrap [&_pre_code]:bg-transparent [&_pre_code]:p-0";

type MarkdownProps = {
  text: string;
  mentions: Mentions;
  /** Its boxes can be ticked. Only for the description, inside its IssueTextCard. */
  canTick?: boolean;
};

const draw = ({ text, mentions, canTick = false }: MarkdownProps, spend: Spend) => {
  try {
    spend("effort", effortOf(text));
    return ReactMarkdown({
      children: text,
      remarkPlugins: [
        [gitHubSyntax, spend],
        limitDepth,
        markBoxes(text),
        linkMentions(mentions),
        keepLineBreaks,
        [limitSize, spend],
      ],
      components: canTick ? tickable : components,
      urlTransform: (url, _key, { properties }) =>
        properties.dataMention !== undefined || SAFE_URL.test(url) ? url : undefined,
    });
  } catch {
    return <p className="whitespace-pre-wrap">{text}</p>;
  }
};

/**
 * Shows what someone wrote. People and agents write it, so it is treated as hostile: it becomes React elements and
 * never HTML, HTML in it is shown as text, and no address in it is loaded or followed by itself. The rules are in
 * docs/work-model.md.
 *
 * Call it and don't render it. It draws at once, so a text it can't take is caught here instead of taking the whole page
 * down, and on a page with many texts the first ones it is called for are the ones that are drawn.
 */
export const drawMarkdown = (props: MarkdownProps, spend = allowTexts(1)()) => (
  <div className={blocks}>{draw(props, spend)}</div>
);

/** For the only text of its kind on a page. */
export const Markdown = (props: MarkdownProps) => drawMarkdown(props);
