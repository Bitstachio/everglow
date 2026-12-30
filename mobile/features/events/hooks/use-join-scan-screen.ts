import { useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppState, Linking } from "react-native";
import { useNotice } from "@/hooks/use-notice";
import { extractInvitationToken, findInvite } from "../lib/invite";

/** The camera as the scanner sees it: still asking, on, or off until Settings turns it on. */
export type CameraState = "checking" | "on" | "off" | "blocked";

/** A code not seen for this long has left the camera's view. */
const OUT_OF_VIEW_MS = 2000;

/**
 * 06.1 Scan and 06.2 Paste a link. A scanned or pasted invite replaces the
 * scanner with the invite itself, so going back from it lands on Home. Anything
 * else stays here and is told apart from an invite that no longer works.
 */
export const useJoinScanScreen = () => {
  const { t } = useTranslation("join");
  const [permission, requestPermission, readPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [pasteVisible, setPasteVisible] = useState(false);
  const [link, setLink] = useState("");
  const [fromClipboard, setFromClipboard] = useState(false);
  const [notAnInvite, setNotAnInvite] = useState(false);
  const { notice, showNotice } = useNotice();
  // Another QR code, while it stays in view: said once, not for every frame.
  const otherCode = useRef({ data: "", seenAt: 0 });
  // A QR stays in view for many frames: open it once.
  const opened = useRef(false);
  // Open the invite only after the paste sheet has fully gone (Android Fabric).
  const pendingToken = useRef<string | null>(null);

  const asking = useRef(false);
  const [couldntAsk, setCouldntAsk] = useState(false);

  /** Asks the phone, one question at a time. Null when the phone couldn't ask. */
  const askForCamera = useCallback(async () => {
    asking.current = true;
    try {
      return await requestPermission();
    } catch {
      setCouldntAsk(true);
      return null;
    } finally {
      asking.current = false;
    }
  }, [requestPermission]);

  const undetermined = permission?.status === "undetermined";
  // Not off while the phone asks for the first time: nobody has refused it yet.
  const camera: CameraState =
    !permission || (undetermined && !couldntAsk)
      ? "checking"
      : permission.granted
        ? "on"
        : permission.canAskAgain
          ? "off"
          : "blocked";

  // Ask once, the first time: the scanner is what this screen is for.
  useEffect(() => {
    if (undetermined && !asking.current) void askForCamera();
  }, [undetermined, askForCamera]);

  // Allowed in Settings meanwhile: the camera comes on when they return.
  const cameraOff = camera === "off" || camera === "blocked";
  useEffect(() => {
    if (!cameraOff) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void readPermission();
    });
    return () => subscription.remove();
  }, [cameraOff, readPermission]);

  const goToInvite = (token: string) => {
    router.replace({ pathname: "/join/[token]", params: { token } });
  };

  const openInvite = (token: string) => {
    if (opened.current) return;
    opened.current = true;
    if (pasteVisible) {
      pendingToken.current = token;
      setPasteVisible(false);
      return;
    }
    goToInvite(token);
  };

  return {
    camera,
    torch,
    pasteVisible,
    link,
    fromClipboard,
    canOpenLink: link.trim().length > 0,
    /** What was pasted has no invite in it. */
    notAnInvite,
    notice,
    onScanned: ({ data }: { data: string }) => {
      const token = extractInvitationToken(data);
      if (token) return openInvite(token);
      if (opened.current || !data.trim()) return;
      const now = Date.now();
      const stillInView = otherCode.current.data === data && now - otherCode.current.seenAt < OUT_OF_VIEW_MS;
      otherCode.current = { data, seenAt: now };
      if (!stillInView) showNotice(t("notAnInvite"));
    },
    onToggleTorch: () => setTorch((on) => !on),
    onAllowCamera: () => {
      if (!asking.current) void askForCamera();
    },
    // Android may still ask: "Ask every time" in Settings only shows once the app asks again.
    onOpenSettings: async () => {
      if (asking.current) return;
      const answer = await askForCamera();
      if (!answer || (!answer.granted && !answer.canAskAgain)) await Linking.openSettings();
    },
    onClose: () => (router.canGoBack() ? router.back() : router.replace("/events")),
    // 06.2: offer the invite on the clipboard, alone or in a message.
    onPasteInstead: async () => {
      setPasteVisible(true);
      const text = await Clipboard.getStringAsync().catch(() => "");
      const invite = findInvite(text);
      if (invite) {
        setLink(invite);
        setFromClipboard(true);
        setNotAnInvite(false);
      }
    },
    onChangeLink: (value: string) => {
      setLink(value);
      setFromClipboard(false);
      setNotAnInvite(false);
    },
    onOpenLink: () => {
      const token = extractInvitationToken(link);
      if (token) openInvite(token);
      else setNotAnInvite(true);
    },
    onClosePaste: () => {
      // Back pressed while the sheet closes on an invite: it isn't opened, so the next one may be.
      if (pendingToken.current) opened.current = false;
      pendingToken.current = null;
      setPasteVisible(false);
    },
    onPasteClosed: () => {
      const token = pendingToken.current;
      if (!token) return;
      pendingToken.current = null;
      goToInvite(token);
    },
  };
};
