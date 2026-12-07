import { PhotoCropModal } from "@/components/photo-crop-modal";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilmGrain } from "@/components/ui/film-grain";
import { IndexRow } from "@/components/ui/index-row";
import { ProfileCard } from "@/components/ui/profile-card";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { DialogCard } from "@/components/ui/dialog-card";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, ScrollView, View } from "react-native";
import { ProfileCardPanel } from "../components/profile-card-panel";
import { useProfileScreen } from "../hooks/use-profile-screen";

/** 14.1 Lab card, and 14.10 the sign-out slip. Opened from your photo on Home. */
const AccountSettingsScreen = () => {
  const { t } = useTranslation(["you", "common"]);
  const {
    user,
    card,
    edit,
    email,
    usageLabel,
    usageValue,
    blockedCount,
    isLoading,
    isChangingPassword,
    signOutVisible,
    onBack,
    onOpenPassword,
    onOpenUsage,
    onOpenBlocked,
    onOpenTerms,
    onOpenPrivacy,
    onSignOut,
    onCloseSignOut,
    onConfirmSignOut,
    onDeleteAccount,
  } = useProfileScreen();
  const { editing, cancel } = edit;

  useEffect(() => {
    if (!editing) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      cancel();
      return true;
    });
    return () => subscription.remove();
  }, [editing, cancel]);

  if (isLoading || !user) {
    return (
      <View className="flex-1 items-center justify-center bg-ground">
        <Spinner label={t("common:actions.loading")} />
      </View>
    );
  }

  const title =
    edit.editing === "name" ? t("editCard.title") : edit.editing === "username" ? t("username.title") : t("title");
  const savingName = edit.editing === "name" && edit.nameForm.formState.isSubmitting;
  const nameDirty = edit.editing === "name" && edit.nameForm.formState.isDirty;

  return (
    <SafeAreaView testID="account-settings" className="flex-1 bg-ground">
      <TopBar
        title={title}
        left={
          edit.editing === "name" ? (
            <Button title={t("common:actions.cancel")} variant="ghost" fullWidth={false} onPress={edit.cancel} />
          ) : edit.editing === "username" ? (
            <BackButton accessibilityLabel={t("common:actions.back")} onPress={edit.cancel} />
          ) : (
            <BackButton testID="account-settings-back" accessibilityLabel={t("common:actions.back")} onPress={onBack} />
          )
        }
        right={
          edit.editing === "name" ? (
            <Button
              title={t("common:actions.save")}
              variant="ghost"
              fullWidth={false}
              onPress={edit.onSaveName}
              isLoading={savingName}
              disabled={!nameDirty || savingName}
            />
          ) : undefined
        }
      />

      <ScrollView className="flex-1" contentContainerClassName="px-5 pb-8 pt-4" keyboardShouldPersistTaps="handled">
        <View className="px-0.5">
          {edit.editing ? (
            <ProfileCardPanel
              card={card}
              editing={edit.editing}
              opensOn={edit.opensOn}
              displayName={edit.displayName}
              nameForm={edit.nameForm}
              onSaveName={edit.onSaveName}
              usernameForm={edit.usernameForm}
              onSaveUsername={edit.onSaveUsername}
              availability={edit.availability}
            />
          ) : (
            <ProfileCard
              {...card}
              photoBusyLabel={edit.isUpdatingAvatar ? t("editCard.updatingPhoto") : undefined}
              onPressPhoto={edit.isUpdatingAvatar ? undefined : edit.onChangePhoto}
              photoAccessibilityLabel={edit.hasAvatar ? t("editCard.changePhoto") : t("editCard.addPhoto")}
            />
          )}
        </View>

        {edit.editing ? null : (
          <View className="mt-11.5">
            <IndexRow label={t("index.email")} value={email} preserveCase />
            <IndexRow
              label={t("index.password")}
              value={isChangingPassword ? t("index.passwordOpening") : undefined}
              onPress={onOpenPassword}
              disabled={isChangingPassword}
            />
            <IndexRow label={usageLabel} value={usageValue} onPress={onOpenUsage} />
            <IndexRow
              label={t("index.blocked")}
              value={blockedCount ? String(blockedCount) : undefined}
              onPress={onOpenBlocked}
            />
            <IndexRow label={t("index.terms")} onPress={onOpenTerms} />
            <IndexRow label={t("index.privacy")} onPress={onOpenPrivacy} />
            <IndexRow action label={t("index.signOut")} onPress={onSignOut} />
            <IndexRow muted label={t("index.delete")} onPress={onDeleteAccount} />
          </View>
        )}
      </ScrollView>

      <FilmGrain />

      <BottomSheet
        visible={signOutVisible}
        onClose={onCloseSignOut}
        kind="confirm"
        accessibilityLabel={t("signOut.title")}
      >
        <DialogCard edge={email} title={t("signOut.title")} body={t("signOut.body")}>
          <Button title={t("signOut.confirm")} mark="⇥" onPress={onConfirmSignOut} />
          <Button title={t("common:actions.cancel")} variant="secondary" mark="‹" onPress={onCloseSignOut} />
        </DialogCard>
      </BottomSheet>

      <PhotoCropModal {...edit.avatarCrop} shape="round" />
    </SafeAreaView>
  );
};

export default AccountSettingsScreen;
