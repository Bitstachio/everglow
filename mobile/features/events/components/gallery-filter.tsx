import { useState } from "react";
import {
  clampGalleryUploadedRange,
  DEFAULT_GALLERY_FILTERS,
  selectEveryoneAddedBy,
  toggleAddedByPerson,
  type GalleryFilters,
} from "../lib/gallery-filters";
import type { EventParticipantResponseDto } from "../types";
import { GalleryFiltersSheet } from "./gallery-filters-sheet";

type GalleryFilterProps = {
  visible: boolean;
  /** The filters the gallery shows now. */
  applied: GalleryFilters;
  participants: EventParticipantResponseDto[];
  currentUserId?: string;
  /** When the gallery opened: nothing was uploaded before that day. */
  galleryOpensAt: string;
  /** The event's time zone: the days that can be picked are its days. */
  timezone: string;
  onClose: () => void;
  onApply: (filters: GalleryFilters) => void;
};

/**
 * The gallery's filter while it is being set. What is ticked stays here until
 * Apply, so a tick renders this sheet and not the page under it.
 */
export const GalleryFilter = ({
  visible,
  applied,
  participants,
  currentUserId,
  galleryOpensAt,
  timezone,
  onClose,
  onApply,
}: GalleryFilterProps) => {
  const [draft, setDraft] = useState(applied);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    // Each opening starts from what is applied, not from what was left last time.
    if (visible) setDraft(applied);
  }
  const setAddedBy = (update: (userIds: string[]) => string[]) =>
    setDraft((current) => ({ ...current, addedByIds: update(current.addedByIds) }));

  return (
    <GalleryFiltersSheet
      visible={visible}
      draft={draft}
      participants={participants}
      currentUserId={currentUserId}
      galleryOpensAt={galleryOpensAt}
      timezone={timezone}
      onClose={onClose}
      onToggleAddedBy={(userId) => setAddedBy((current) => toggleAddedByPerson(current, userId))}
      onSetAddedBy={(userIds) => setAddedBy(() => userIds)}
      onResetAddedBy={() => setAddedBy(selectEveryoneAddedBy)}
      onChangeUploadedFrom={(day) => setDraft((current) => clampGalleryUploadedRange(current, "uploadedFrom", day))}
      onChangeUploadedTo={(day) => setDraft((current) => clampGalleryUploadedRange(current, "uploadedTo", day))}
      onReset={() => setDraft(DEFAULT_GALLERY_FILTERS)}
      onApply={() => onApply(draft)}
    />
  );
};
