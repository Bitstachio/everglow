import { useState, type ReactElement } from "react";
import { FlatList, View, type RefreshControlProps } from "react-native";
import type { GalleryPhoto } from "../lib/event-page";
import type { HeldTile } from "../lib/hold-preview";
import type { PhotoOption, PhotoRights } from "../lib/photo-options";
import type { UploadingPhoto } from "../lib/upload-queue-view";
import { GalleryTile } from "./gallery-tile";
import { UploadingTile } from "./uploading-tile";

/** A photo on the grid: one in the event, or one still uploading from the queue. */
export type GridItem = { kind: "photo"; frame: GalleryPhoto } | { kind: "uploading"; frame: UploadingPhoto };

/**
 * The list works in blocks of four lines, known by their place, and each photo
 * in them by its own id. When a photo arrives or goes, the others move along
 * one place and stay mounted, except the one that crosses into the next block.
 * `numColumns` would name every line after its three photos instead, and build
 * every line below the change anew.
 */
const BLOCK_SIZE = 12;

const inBlocks = (items: GridItem[]) =>
  Array.from({ length: Math.ceil(items.length / BLOCK_SIZE) }, (_, index) =>
    items.slice(index * BLOCK_SIZE, (index + 1) * BLOCK_SIZE),
  );

type TileProps = {
  eventId: string;
  selectedIds: Set<string>;
  hidesSelectHints: boolean;
  /** The local file of a photo just added from this phone. */
  localFileFor: (photoId: string) => string | undefined;
  rights: PhotoRights;
  givesWay: () => boolean;
  onOpen: (frame: GalleryPhoto) => void;
  onHold: (frame: GalleryPhoto, tile: HeldTile) => void;
  onOption: (option: PhotoOption, frame: GalleryPhoto) => void;
  onPreviewReady: (photoId: string) => void;
  onOpenUploads: () => void;
};

type GalleryGridProps = TileProps & {
  items: GridItem[];
  header: ReactElement;
  /** In the photos' place when there are none. */
  empty: ReactElement | null;
  footer: ReactElement | null;
  refreshControl: ReactElement<RefreshControlProps>;
  onEndReached: () => void;
  /** Room under the last line, so it clears the controls over the foot of the page. */
  bottomSpace: number;
  /** Off while a photo is held above it: the same finger must not scroll what is under it. */
  scrollEnabled: boolean;
};

const Block = ({ items, ...tile }: TileProps & { items: GridItem[] }) => (
  <View className="flex-row flex-wrap px-0.5">
    {items.map((item) =>
      item.kind === "photo" ? (
        <GalleryTile
          key={item.frame.photo.id}
          frame={item.frame}
          placeholderUri={tile.localFileFor(item.frame.photo.id)}
          selected={tile.selectedIds.has(item.frame.photo.id)}
          hidesSelectHint={tile.hidesSelectHints}
          onOpen={tile.onOpen}
          rights={tile.rights}
          givesWay={tile.givesWay}
          onHold={tile.onHold}
          onOption={tile.onOption}
          onPreviewReady={tile.onPreviewReady}
        />
      ) : (
        <UploadingTile
          key={item.frame.item.key}
          eventId={tile.eventId}
          item={item.frame.item}
          number={item.frame.number}
          crossed={item.frame.crossed}
          onPress={tile.onOpenUploads}
        />
      ),
    )}
  </View>
);

/** The event's photos, three to a line, under the page's header. */
export const GalleryGrid = ({
  items,
  header,
  empty,
  footer,
  refreshControl,
  onEndReached,
  bottomSpace,
  scrollEnabled,
  ...tile
}: GalleryGridProps) => {
  const blocks = inBlocks(items);
  // The list draws a new page's blocks one step after it gets them. A foot that went at once would make the page
  // shorter for that step, and Android would move the photos down to its end. So its room stays until the page grows.
  const [drawnBlocks, setDrawnBlocks] = useState(blocks.length);
  const [footHeight, setFootHeight] = useState(0);
  return (
    <FlatList
      testID="event-gallery"
      data={blocks}
      keyExtractor={(_, index) => `block-${index}`}
      renderItem={({ item }) => <Block items={item} {...tile} />}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      ListFooterComponent={
        <View
          testID="event-gallery-foot"
          style={{ minHeight: blocks.length > drawnBlocks ? footHeight : 0 }}
          onLayout={(event) => setFootHeight(event.nativeEvent.layout.height)}
        >
          {footer}
        </View>
      }
      onContentSizeChange={() => setDrawnBlocks(blocks.length)}
      contentContainerStyle={{ paddingBottom: bottomSpace }}
      refreshControl={refreshControl}
      scrollEnabled={scrollEnabled}
      onEndReached={onEndReached}
      // The next page is asked for a screen early, so a steady scroll doesn't reach the end.
      onEndReachedThreshold={1}
      // Blocks, not photos: two fill the first screen, and nine screens stay mounted instead of the
      // list's own 21, which held hundreds of pictures in memory.
      initialNumToRender={2}
      maxToRenderPerBatch={2}
      windowSize={9}
    />
  );
};
