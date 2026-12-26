import type { Metadata } from "next";

type SharePage = {
  title: string;
  description: string;
  /** The page's own address, such as `/en/terms`. */
  path?: string;
  /** 1200 x 630, in `public/`. It must name no event: the same picture goes with every link. */
  image: { url: string; alt: string };
};

/** A page's title and description, and the card a chat app or social network shows for a link to it. */
export const shareMetadata = ({ title, description, path, image }: SharePage): Metadata => {
  const images = [{ ...image, width: 1200, height: 630 }];
  return {
    metadataBase: new URL("https://everglow.social"),
    title,
    description,
    openGraph: { title, description, url: path, siteName: "Everglow", type: "website", images },
    twitter: { card: "summary_large_image", title, description, images },
  };
};
