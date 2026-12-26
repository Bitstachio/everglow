import { Avatar } from "@/components/ui/avatar";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { Monochrome } from "@/components/ui/monochrome";
import { RetryingPhoto } from "@/components/ui/retrying-photo";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text, View } from "react-native";
import { GalleryDeleteDialog } from "@/features/events/components/gallery-delete-dialog";
import { originalCacheKey, photoPreview } from "@/features/events/lib/photo-preview";
import { RemovePersonDialog } from "@/features/events/components/remove-person-dialog";
import { PAGE_TOP, PICTURE_GAP, usePictureHeight } from "../hooks/use-picture-height";
import { useReportCheckScreen } from "../hooks/use-report-check-screen";

/**
 * A label and its short value on a ruled line; several values have a line each. The label keeps to one line, level with the value's first,
 * and the value is never cut: with large text it moves under the label.
 */
const Fact = ({ label, value }: { label: string; value: string }) => (
  <View className="min-h-11 flex-row flex-wrap content-center items-baseline gap-x-3 gap-y-1 border-b border-line py-2.5">
    <EdgePrint className="shrink-0">{label}</EdgePrint>
    <EdgePrint tone="text" className="shrink grow basis-44 text-right">
      {value}
    </EdgePrint>
  </View>
);

type NotesProps = {
  /** Drawn once above the notes: "Note", or "Notes" for several. */
  heading: string;
  /** Read out before each note. */
  label: string;
  notes: string[];
};

/** What reporters wrote, in plain type and in full, each on its own ruled line under one label. */
const Notes = ({ heading, label, notes }: NotesProps) => (
  <View className="pt-2.5">
    <EdgePrint accessibilityElementsHidden importantForAccessibility="no">
      {heading}
    </EdgePrint>
    {notes.map((note, index) => (
      <View
        key={index}
        accessible
        accessibilityLabel={`${label}, ${note}`}
        className={`border-b border-line pb-2.5 ${index === 0 ? "pt-1" : "pt-2.5"}`}
      >
        <Text className="font-sans text-body text-text">{note}</Text>
      </View>
    ))}
  </View>
);

/** 10.9 Decide, and 10.10 Went to Everglow. */
const ReportCheckScreen = () => {
  const { t } = useTranslation(["report", "common", "event"]);
  const screen = useReportCheckScreen();
  const picture = usePictureHeight(!screen.withEverglow && screen.notes.length > 0);
  const pictureSize = picture.height ? { height: picture.height } : { aspectRatio: 1 };

  const print =
    screen.kind === "frame" ? (
      screen.withEverglow ? (
        <View testID="report-check-picture" className="items-center justify-center bg-frame-empty" style={pictureSize}>
          <EdgePrint>{t("everglow.hidden")}</EdgePrint>
        </View>
      ) : !screen.photo ? null : (
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={screen.revealed ? t("decide.lookedLabel") : t("decide.lookLabel")}
          disabled={screen.revealed}
          onPress={screen.onReveal}
          className="overflow-hidden bg-frame-empty active:opacity-80"
          // Once tapped it is the whole photo, in its own shape.
          style={screen.revealed && screen.photoShape ? { aspectRatio: screen.photoShape } : pictureSize}
        >
          <RetryingPhoto
            {...(screen.revealed
              ? { uri: screen.photo.url, cacheKey: originalCacheKey(screen.photo.id) }
              : photoPreview(screen.photo))}
            testID="report-check-photo"
            className="h-full w-full"
            contentFit="cover"
            blurRadius={screen.revealed ? 0 : 40}
            onLoad={({ source }) => screen.onPhotoLoad(source.width, source.height)}
          />
          {screen.revealed ? null : (
            <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
              <EdgePrint tone="text">{t("decide.tapToLook")}</EdgePrint>
            </View>
          )}
        </Pressable>
      )
    ) : !screen.subject ? null : (
      <View testID="report-check-picture" className="overflow-hidden bg-frame-empty" style={pictureSize}>
        <Monochrome className="h-full w-full">
          <Avatar
            userId={screen.subject.userId}
            name={screen.subject.name}
            uri={screen.subject.avatarUrl}
            size="fill"
          />
        </Monochrome>
      </View>
    );

  const detailsTop = print ? { marginTop: PICTURE_GAP } : undefined;

  const body = screen.isLoading ? (
    <Spinner label={t("common:actions.loading")} />
  ) : screen.loadFailure ? (
    <ScreenState
      inline
      state="error"
      message={screen.loadFailure.message}
      offline={screen.loadFailure.offline}
      onRetry={screen.loadFailure.refused ? undefined : screen.onRetry}
      retrying={screen.retryingLoad}
    />
  ) : screen.isGone ? (
    <Text className="font-sans text-body text-text-2">{t("decide.gone")}</Text>
  ) : (
    <>
      {print}
      {screen.withEverglow ? (
        <View className="gap-3" style={detailsTop} onLayout={picture.onDetailsLayout}>
          <Display variant="slip" dim={t("everglow.titleDim")}>
            {t("everglow.title")}
          </Display>
          <Text className="font-sans text-body text-text-2">
            {screen.kind === "frame" ? t("everglow.bodyPhoto") : t("everglow.bodyPerson")}
          </Text>
        </View>
      ) : (
        <View style={detailsTop}>
          {screen.kind === "frame" && !screen.photo ? (
            <Text className="mb-2.5 font-sans text-body text-text-2">{t("decide.photoGone")}</Text>
          ) : null}
          <View testID="report-check-details" onLayout={picture.onDetailsLayout}>
            <Fact label={t("decide.reason", { count: screen.reasons.length })} value={screen.reasons.join("\n")} />
            <Fact
              label={screen.kind === "frame" ? t("decide.addedBy") : t("decide.person")}
              value={screen.personName}
            />
            {screen.addedAt ? <Fact label={t("decide.addedAt")} value={screen.addedAt} /> : null}
          </View>
          {screen.notes.length ? (
            <Notes
              heading={t("decide.notes", { count: screen.notes.length })}
              label={t("decide.note")}
              notes={screen.notes}
            />
          ) : null}
        </View>
      )}
    </>
  );

  // Decided elsewhere and 10.10 both leave nothing to do but acknowledge it.
  const actions =
    screen.isGone || screen.withEverglow ? (
      <Button title={t("everglow.ok")} variant="secondary" onPress={screen.onBack} />
    ) : screen.isLoading || screen.loadFailure ? null : (
      <>
        {/* Here and not on the page, so it is in view whenever the buttons are. */}
        {screen.everglowNote ? <Text className="font-sans text-body text-text-2">{screen.everglowNote}</Text> : null}
        {screen.error ? (
          <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
            {screen.error}
          </Text>
        ) : null}
        {screen.canRemoveFrame ? (
          <Button
            title={t("decide.removePhoto")}
            variant="danger"
            isLoading={screen.pending === "REMOVE_PHOTO"}
            disabled={!!screen.pending}
            onPress={screen.onRemoveFrame}
          />
        ) : null}
        {screen.canRemovePerson ? (
          <Button
            title={screen.removePersonLabel}
            variant={screen.kind === "frame" ? "secondary" : "danger"}
            forward
            isLoading={screen.pending === "REMOVE_MEMBER"}
            disabled={!!screen.pending}
            onPress={screen.onRemovePerson}
          />
        ) : null}
        <Button
          title={screen.keepLabel}
          variant="ghost"
          className={screen.pending ? undefined : "opacity-80"}
          isLoading={screen.pending === "DISMISS"}
          disabled={!!screen.pending}
          onPress={screen.onKeep}
        />
      </>
    );

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={screen.title}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={screen.onBack} />}
      />
      <ScrollView
        testID="report-check-page"
        className="flex-1"
        contentContainerClassName="px-5 pb-6"
        contentContainerStyle={{ paddingTop: PAGE_TOP }}
        onLayout={picture.onPageLayout}
      >
        {body}
      </ScrollView>
      {actions ? <View className="gap-2.5 px-5 pb-footer pt-3">{actions}</View> : null}
      <FilmGrain />
      {/* 10.9 departs from its drawing here: a removal confirms first, with the same slips as the roll. */}
      <BottomSheet
        visible={screen.confirming === "frame" && !!screen.photo}
        onClose={screen.onCancelConfirm}
        kind="confirm"
        accessibilityLabel={t("event:gallery.deleteTitle", { count: 1 })}
      >
        {screen.photo ? (
          <GalleryDeleteDialog
            count={1}
            busy={false}
            onCancel={screen.onCancelConfirm}
            onConfirm={screen.onConfirmRemoveFrame}
          />
        ) : null}
      </BottomSheet>
      <BottomSheet
        visible={screen.confirming === "person"}
        onClose={screen.onCancelConfirm}
        kind="confirm"
        accessibilityLabel={t("event:remove.title", {
          name: (screen.subject?.name || t("check.left")).split(" ")[0],
        })}
      >
        {screen.subject ? (
          <RemovePersonDialog
            name={screen.subject.name || t("check.left")}
            frameCount={screen.subject.photoCount}
            reportedFrame={screen.kind === "frame"}
            onConfirm={screen.onConfirmRemovePerson}
            onCancel={screen.onCancelConfirm}
          />
        ) : null}
      </BottomSheet>
    </SafeAreaView>
  );
};

export default ReportCheckScreen;
