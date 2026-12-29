import type { AppIcon } from "@/components/ui/app-icon";
import type { TFunction } from "i18next";
import { CheckCircle, DownloadSimple, Export, Flag, Prohibit, Trash } from "phosphor-react-native";
import type { ComponentProps } from "react";
import type { PhotoResponseDto } from "../types";
import { firstName, type GalleryPhoto } from "./event-page";

/** Who is looking, and what the event lets them delete. */
export type PhotoRights = {
  userId?: string;
  /** Nobody can delete while the event is on hold. */
  canDelete: boolean;
  /** Organizers. */
  canDeleteOthers: boolean;
};

export type PhotoOption = "save" | "share" | "select" | "report" | "block" | "delete";

/** One option, as a menu shows it and a screen reader offers it on the photo. */
export type PhotoRow = {
  option: PhotoOption;
  label: string;
  icon: ComponentProps<typeof AppIcon>["icon"];
  danger?: boolean;
};

type Translate = TFunction<["event", "report"]>;

const isOwnPhoto = (photo: Pick<PhotoResponseDto, "addedById">, userId?: string) =>
  !!userId && photo.addedById === userId;

export const canDeletePhoto = (photo: Pick<PhotoResponseDto, "addedById">, rights: PhotoRights) =>
  rights.canDelete && (rights.canDeleteOthers || isOwnPhoto(photo, rights.userId));

/** What someone may do with a photo besides saving and sharing it. */
export const photoActions = (frame: GalleryPhoto, rights: PhotoRights) => {
  const isOwn = isOwnPhoto(frame.photo, rights.userId);
  return {
    isOwn,
    canReport: !isOwn,
    // Only someone still in the event: whoever left has no name to show, and a block needs an
    // event in common. Someone already blocked only shows up in an event you organize, and
    // Unblock is in People.
    canBlock: !isOwn && frame.uploader !== null && !frame.uploader.isBlockedByCaller,
    canDelete: canDeletePhoto(frame.photo, rights),
  };
};

/** Whose photo it is, in full, or null while that can't be said. */
export const photoOwnerName = (t: Translate, frame: GalleryPhoto | null) => {
  if (!frame || frame.namePending) return null;
  return (
    frame.uploader?.name ??
    frame.by ??
    (frame.deleted ? t("event:photo.deletedAccount") : t("event:gallery.unknownUploader"))
  );
};

/** What a screen reader calls the open photo. */
export const photoOwnerLabel = (t: Translate, frame: GalleryPhoto) => {
  const name = photoOwnerName(t, frame);
  return name ? t("event:gallery.photoBy", { name }) : t("event:photo.label", { number: frame.number });
};

/** Report, Block and Delete, as far as they are allowed. Delete is last. */
export const photoMenuRows = (
  t: Translate,
  frame: GalleryPhoto | null,
  {
    name,
    isOwn,
    canReport,
    canBlock,
    canDelete,
  }: ReturnType<typeof photoActions> & { /** Whose photo it is. */ name: string | null },
): PhotoRow[] => {
  const rows: PhotoRow[] = [];
  if (canReport) rows.push({ option: "report", label: t("report:menu.reportPhoto"), icon: Flag });
  if (canBlock && name)
    rows.push({ option: "block", label: t("report:menu.block", { name: firstName(name) }), icon: Prohibit });
  if (canDelete)
    rows.push({
      option: "delete",
      label: isOwn
        ? t("event:viewer.deleteOwn")
        : frame?.by
          ? t("event:viewer.deleteOther", { name })
          : // Whoever left, or deleted their account, has no name to show.
            t("event:viewer.deleteDeleted"),
      icon: Trash,
      danger: true,
    });
  return rows;
};

/** Everything a photo in the grid offers: what the open photo has on its bar and in its menu, and Select. */
export const photoOptionRows = (t: Translate, frame: GalleryPhoto, rights: PhotoRights): PhotoRow[] => [
  { option: "save", label: t("event:viewer.save"), icon: DownloadSimple },
  { option: "share", label: t("event:viewer.shareAction"), icon: Export },
  { option: "select", label: t("event:gallery.select"), icon: CheckCircle },
  ...photoMenuRows(t, frame, { name: photoOwnerName(t, frame), ...photoActions(frame, rights) }),
];
