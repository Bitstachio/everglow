import { View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import type { GalleryPhoto } from "../../lib/event-page";
import { ViewerPhoto } from "./viewer-photo";
import { loadsPhoto, pageWindow } from "./paging";
import type { RenewPhoto } from "./use-viewer-photo";
import { usePhotoPageStyle, usePhotoZoomIn, type usePhotoPager } from "./use-photo-pager";

type Pager = ReturnType<typeof usePhotoPager>;

const PhotoPage = ({
  frame,
  page,
  index,
  width,
  label,
  fadeMs,
  pager,
  onRetry,
}: {
  frame: GalleryPhoto;
  page: number;
  index: number;
  width: number;
  label: string;
  fadeMs: number;
  pager: Pager;
  onRetry: RenewPhoto;
}) => {
  const active = page === index;
  const style = usePhotoPageStyle(pager.zoom, active);
  const zoomIn = usePhotoZoomIn(pager.zoom, frame.photo.id);
  return (
    <Animated.View
      testID={`photo-page-${frame.photo.id}`}
      pointerEvents={active ? "auto" : "none"}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
      style={[{ position: "absolute", top: 0, bottom: 0, left: page * pager.stride, width }, style]}
    >
      <ViewerPhoto
        frame={frame}
        label={label}
        active={active}
        full={loadsPhoto(page, index)}
        zoomIn={active ? zoomIn : 0}
        zoomedSize={pager.zoomedSize}
        fadeMs={fadeMs}
        onAspect={(aspect) => pager.onPhotoAspect(frame.photo.id, aspect)}
        onRetry={onRetry}
      />
    </Animated.View>
  );
};

/**
 * The viewport the frames slide through. Only a window of frames around the
 * current one is mounted, each at its own place on the strip, so a long roll
 * costs the same as a short one and a neighbour keeps its image as it
 * becomes current.
 */
export const PhotoPager = ({
  frame,
  frames,
  index,
  width,
  label,
  fadeMs,
  pager,
  onRetry,
}: {
  frame: GalleryPhoto;
  frames: GalleryPhoto[];
  index: number;
  width: number;
  label: string;
  fadeMs: number;
  pager: Pager;
  onRetry: RenewPhoto;
}) => {
  const { first, last } = pageWindow(index, frames.length);
  return (
    <GestureDetector gesture={pager.gesture}>
      <View testID="photo-viewer-pager" className="flex-1 overflow-hidden" onLayout={pager.onLayout}>
        <Animated.View style={[{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }, pager.stripStyle]}>
          {frames.slice(first, last + 1).map((item, offset) => (
            <PhotoPage
              key={item.photo.id}
              // The open frame may carry a renewed URL the list does not have yet.
              frame={first + offset === index ? frame : item}
              page={first + offset}
              index={index}
              width={width}
              label={label}
              fadeMs={fadeMs}
              pager={pager}
              onRetry={onRetry}
            />
          ))}
        </Animated.View>
      </View>
    </GestureDetector>
  );
};
