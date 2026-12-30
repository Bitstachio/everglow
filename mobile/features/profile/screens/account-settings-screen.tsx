import { PhotoCropModal } from "@/components/photo-crop-modal";
import { PhotoMenuSheet } from "@/components/photo-menu-sheet";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilmGrain } from "@/components/ui/film-grain";
import { FormColumn } from "@/components/ui/form-column";
import { IndexGroup } from "@/components/ui/index-group";
import { IndexRow } from "@/components/ui/index-row";
import { ProfileCard } from "@/components/ui/profile-card";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { DialogCard } from "@/components/ui/dialog-card";
import { ScreenState } from "@/components/ui/screen-state";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, View } from "react-native";
import { ChangeUsernameButton } from "../components/change-username-button";
import { DisplayNameSheet } from "../components/display-name-sheet";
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
    notificationsValue,
    blockedCount,
    isLoading,
    isChangingPassword,
    signOutVisible,
    signOutBody,
    onBack,
    passwordProvider,
    onOpenPassword,
    onOpenUsage,
    onOpenNotifications,
    onOpenBlocked,
    onOpenTerms,
    onOpenPrivacy,
    onOpenChildSafety,
    contactEmail,
    onContactUs,
    onSignOut,
    onCloseSignOut,
    onConfirmSignOut,
    onDeleteAccount,
  } = useProfileScreen();
  const { editing, cancel } = edit;
  const isUsernameSubmitting = editing === "username" && edit.usernameForm.formState.isSubmitting;
  const handleCancel = useCallback(() => {
    if (isUsernameSubmitting) return;
    cancel();
  }, [isUsernameSubmitting, cancel]);

  // Only while this screen is in front: a screen opened over it gets its own back.
  useFocusEffect(
    useCallback(() => {
      if (!editing) return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        handleCancel();
        return true;
      });
      return () => subscription.remove();
    }, [editing, handleCancel]),
  );

  if (isLoading || !user) return <ScreenState state="loading" onBack={onBack} />;

  const title = edit.editing === "username" ? t("username.title") : t("title");

  return (
    <SafeAreaView testID="account-settings" className="flex-1 bg-ground">
      <TopBar
        title={title}
        left={
          edit.editing === "username" ? (
            <BackButton
              accessibilityLabel={t("common:actions.back")}
              onPress={handleCancel}
              disabled={isUsernameSubmitting}
            />
          ) : (
            <BackButton testID="account-settings-back" accessibilityLabel={t("common:actions.back")} onPress={onBack} />
          )
        }
      />

      <FormColumn
        contentClassName="px-5 pb-8 pt-4"
        footer={
          edit.editing === "username" && !edit.opensOn ? (
            <View className="px-5 pb-footer pt-3">
              <ChangeUsernameButton
                username={edit.username}
                isChanged={edit.isUsernameChanged}
                isSubmitting={edit.usernameForm.formState.isSubmitting}
                availability={edit.availability}
                onSubmit={edit.onSaveUsername}
              />
            </View>
          ) : null
        }
      >
        <View className="px-0.5">
          {edit.editing ? (
            <ProfileCardPanel
              card={card}
              editing={edit.editing}
              opensOn={edit.opensOn}
              displayName={edit.displayName}
              usernameForm={edit.usernameForm}
              username={edit.username}
              usernameView={edit.usernameView}
              onLeaveUsername={edit.onLeaveUsername}
              saveError={edit.usernameSaveError}
              onSaveUsername={edit.onSaveUsername}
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
          <View className="mt-11.5 gap-10">
            <IndexGroup title={t("index.groups.account")}>
              <IndexRow label={t("index.email")} value={email} preserveCase />
              <IndexRow
                label={t("index.password")}
                value={isChangingPassword ? t("index.passwordOpening") : passwordProvider}
                onPress={isChangingPassword ? undefined : onOpenPassword}
              />
              <IndexRow label={usageLabel} value={usageValue} onPress={onOpenUsage} />
              <IndexRow label={t("index.notifications")} value={notificationsValue} onPress={onOpenNotifications} />
            </IndexGroup>
            <IndexGroup title={t("index.groups.safety")}>
              <IndexRow
                label={t("index.blocked")}
                value={blockedCount ? String(blockedCount) : undefined}
                onPress={onOpenBlocked}
              />
              <IndexRow label={t("index.childSafety")} onPress={onOpenChildSafety} />
            </IndexGroup>
            <IndexGroup title={t("index.groups.about")}>
              <IndexRow label={t("index.terms")} onPress={onOpenTerms} />
              <IndexRow label={t("index.privacy")} onPress={onOpenPrivacy} />
              <IndexRow label={t("index.contact")} value={contactEmail} preserveCase onPress={onContactUs} />
            </IndexGroup>
            <IndexGroup>
              <IndexRow action label={t("index.signOut")} onPress={onSignOut} />
              <IndexRow danger label={t("index.delete")} onPress={onDeleteAccount} />
            </IndexGroup>
          </View>
        )}
      </FormColumn>

      <FilmGrain />

      <DisplayNameSheet
        visible={edit.nameVisible}
        onClose={edit.cancelName}
        form={edit.nameForm}
        onSave={edit.onSaveName}
      />

      <BottomSheet
        visible={signOutVisible}
        onClose={onCloseSignOut}
        kind="confirm"
        accessibilityLabel={t("signOut.title")}
      >
        <DialogCard
          edge={email}
          title={t("signOut.title")}
          body={signOutBody}
          actions={
            <>
              <Button testID="sign-out-confirm" title={t("signOut.confirm")} onPress={onConfirmSignOut} />
              <Button title={t("common:actions.cancel")} variant="secondary" onPress={onCloseSignOut} />
            </>
          }
        />
      </BottomSheet>

      <PhotoMenuSheet {...edit.avatarMenu} />

      <PhotoCropModal {...edit.avatarCrop} shape="round" />
    </SafeAreaView>
  );
};

export default AccountSettingsScreen;
